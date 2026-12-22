// Frota de chips do WhatsApp (API não oficial, Evolution por QR code) — pedido do dono 17/12/2026.
//
// Por quê: a API oficial da Meta custou ~R$ 4 mil entre 20/11 e 08/12/2026 e o dono quer cortá-la.
// Em vez de um número só (que já foi suspenso duas vezes e derruba tudo junto), vários chips:
//   - cada cliente fica PRESO a um chip (a conversa não pula de número);
//   - cliente novo vai para o chip ligado e conectado que menos mandou hoje;
//   - cada chip tem teto de envios por dia (menor enquanto está "aquecendo");
//   - se o chip do cliente cair, tenta o próximo; a API oficial só entra quando a frota inteira falha
//     (quem decide isso é quem chama — ver src/lib/whatsapp.js).
//
// Mora na tabela `config`:
//   whatsapp_frota                → { segredo, chips: [...] } (configuração do painel)
//   frota_cliente_<telefone>      → { chipId, at } (a que chip o cliente pertence)
//   frota_uso_<chipId>_<AAAA-MM-DD> → { enviados } (quantos envios automáticos o chip fez no dia, BRT)
//
// Este módulo não importa src/lib/whatsapp.js (que importa este): endereço e chave global da
// Evolution chegam por parâmetro.

import { getSupabaseEdge } from './supabase-edge.js';
import { formatToWhatsAppNumber } from './whatsappTemplates.js';
import { tempoDigitando, tempoGravando, tempoAnexo } from './humanizar.js';
import { numeroDoDono } from './ownerPhone.js';
import { somarSinal } from './saudeChip.js';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite.js';

export const CHAVE_FROTA = 'whatsapp_frota';
export const MAX_CHIPS = 12;
// Sem teto prático por padrão (decisão do dono 17/12/2026: prefere arriscar o chip a pagar a Meta).
// O limite e o aquecimento continuam no painel para quem quiser usar.
export const LIMITE_DIA_PADRAO = 1000;
export const LIMITE_AQUECENDO = 20;
const PREFIXO_INSTANCIA = 'nsmusic-chip-';
const CACHE_ESTADO_MS = 60 * 1000;
const JANELA_CONVERSA_MS = 24 * 60 * 60 * 1000;

const estadosEmCache = new Map(); // instanceName → { estado, em }

function idValido(id) {
  return /^[a-z0-9]{4,16}$/.test(String(id || ''));
}

export function gerarIdChip() {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 8);
}

export function gerarSegredoFrota() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function normalizarChip(c) {
  const v = c && typeof c === 'object' ? c : {};
  const id = idValido(v.id) ? String(v.id) : '';
  if (!id) return null;
  const limite = Number.parseInt(v.limiteDia, 10);
  return {
    id,
    apelido: String(v.apelido || '').trim().slice(0, 40) || `Chip ${id.slice(0, 4)}`,
    instanceName: `${PREFIXO_INSTANCIA}${id}`,
    apiKey: typeof v.apiKey === 'string' ? v.apiKey.trim() : '',
    ligado: v.ligado !== false,
    aquecendo: v.aquecendo === true,
    limiteDia: Number.isFinite(limite) && limite > 0 ? Math.min(limite, 5000) : LIMITE_DIA_PADRAO,
    numero: String(v.numero || '').replace(/\D/g, '').slice(0, 15),
    criadoEm: typeof v.criadoEm === 'string' ? v.criadoEm : new Date().toISOString(),
    // Quando o QR deste cadastro passou a ser lido por OUTRO número (ver anotarNumero).
    numeroTrocadoEm: typeof v.numeroTrocadoEm === 'string' ? v.numeroTrocadoEm : '',
    // Último problema de conexão informado pelo WhatsApp: { tipo: 'banido'|'deslogado', codigo, em }.
    problema: v.problema && ['banido', 'deslogado'].includes(v.problema.tipo)
      ? { tipo: v.problema.tipo, codigo: Number(v.problema.codigo) || null, em: String(v.problema.em || '') }
      : null,
  };
}

export function normalizarFrota(valor) {
  const v = valor && typeof valor === 'object' ? valor : {};
  const chips = (Array.isArray(v.chips) ? v.chips : []).map(normalizarChip).filter(Boolean).slice(0, MAX_CHIPS);
  return {
    segredo: /^[a-f0-9]{32,64}$/.test(String(v.segredo || '')) ? String(v.segredo) : '',
    chips,
    // Versão dos eventos do webhook já aplicada nos chips (2 = com confirmação de entrega).
    webhookVersao: Number(v.webhookVersao) || 1,
  };
}

/** Teto de envios automáticos do chip hoje. */
export function limiteDoChip(chip) {
  return chip.aquecendo ? Math.min(chip.limiteDia, LIMITE_AQUECENDO) : chip.limiteDia;
}

/** Dia corrente em Brasília (AAAA-MM-DD). */
export function diaBr(agora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}

/**
 * Telefone em uma forma só, para as chaves da tabela `config`. O pedido guarda "94 98126-2610" e o
 * WhatsApp avisa "559481262610@s.whatsapp.net" (conta antiga, sem o 9): os dois têm de cair na mesma
 * chave, senão a fila e o vínculo do cliente com o chip não se encontram.
 */
export function telefoneCanonico(telefone) {
  const n = String(formatToWhatsAppNumber(telefone) || '').replace(/\D/g, '');
  // Celular brasileiro sem o 9 (55 + DDD + 8 dígitos começando em 6-9): põe o 9.
  if (n.length === 12 && n.startsWith('55') && /[6-9]/.test(n[4])) return `${n.slice(0, 4)}9${n.slice(4)}`;
  return n;
}

export function chaveCliente(telefone) {
  return `frota_cliente_${telefoneCanonico(telefone)}`;
}

export function chaveUso(chipId, dia) {
  return `frota_uso_${chipId}_${dia}`;
}

/**
 * Em que ordem tentar os chips para este cliente (função pura, testada).
 *   1. o chip a que ele já pertence, se estiver ligado, conectado e abaixo do teto;
 *   2. os outros chips ligados, conectados e abaixo do teto, do que menos mandou hoje ao que mais mandou.
 * Chip desligado, desconectado ou no teto do dia fica fora.
 *
 * @param {{chips: object[], estados: Record<string,string>, uso: Record<string,number>, vinculoChipId?: string}} p
 */
export function ordemDosChips({ chips, estados = {}, uso = {}, vinculoChipId = '' }) {
  const disponiveis = (chips || []).filter((c) => c.ligado
    && !c.problema
    && estados[c.id] === 'open'
    && (uso[c.id] || 0) < limiteDoChip(c));
  const vinculado = disponiveis.find((c) => c.id === vinculoChipId);
  const resto = disponiveis
    .filter((c) => c.id !== vinculoChipId)
    .sort((a, b) => ((uso[a.id] || 0) / limiteDoChip(a)) - ((uso[b.id] || 0) / limiteDoChip(b)));
  return vinculado ? [vinculado, ...resto] : resto;
}

/** Variantes do número para envio: com e sem o 9 do celular (contas antigas sem o 9). */
export function variantesDoNumero(telefone) {
  const n = formatToWhatsAppNumber(telefone);
  if (!n) return [];
  const lista = [n];
  if (n.startsWith('55') && n.length === 13 && n[4] === '9') lista.push(`${n.slice(0, 4)}${n.slice(5)}`);
  return lista;
}

export function evolutionDoChip(base, chip) {
  return {
    baseUrl: String(base?.baseUrl || '').replace(/\/$/, ''),
    apiKey: chip.apiKey || base?.token || '',
    chaveGlobal: base?.token || '',
    instanceName: chip.instanceName,
  };
}

async function chamar(evo, caminho, { method = 'POST', body, chave, timeoutMs = 15000 } = {}) {
  const res = await fetch(`${evo.baseUrl}${caminho}`, {
    method,
    headers: { apikey: chave || evo.apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}

export async function estadoDoChip(evo, { usarCache = true } = {}) {
  const emCache = estadosEmCache.get(evo.instanceName);
  if (usarCache && emCache && Date.now() - emCache.em < CACHE_ESTADO_MS) return emCache.estado;
  let estado = 'erro';
  try {
    const r = await chamar(evo, `/instance/connectionState/${evo.instanceName}`, { method: 'GET', timeoutMs: 8000 });
    if (r.status === 404) estado = 'inexistente';
    else if (r.ok) estado = String(r.json?.instance?.state || r.json?.state || 'desconhecido');
  } catch (e) {
    estado = 'erro';
  }
  estadosEmCache.set(evo.instanceName, { estado, em: Date.now() });
  return estado;
}

function marcarCaido(evo) {
  estadosEmCache.set(evo.instanceName, { estado: 'falhou', em: Date.now() });
}

export async function carregarFrota(env = {}) {
  const supabase = getSupabaseEdge(env);
  if (!supabase) return { supabase: null, frota: normalizarFrota(null) };
  const { data, error } = await supabase.from('config').select('valor').eq('chave', CHAVE_FROTA).maybeSingle();
  if (error) throw new Error('Falha ao ler a frota de chips.');
  return { supabase, frota: normalizarFrota(data?.valor) };
}

/**
 * Nome da instância de um chip conectado, para consultas que não mandam mensagem (ex.: "esse número
 * tem WhatsApp?" no /criar). Devolve '' se nenhum chip ligado estiver conectado.
 */
export async function instanciaDeConsulta(env, evoBase) {
  try {
    const { frota } = await carregarFrota(env);
    for (const chip of frota.chips.filter((c) => c.ligado)) {
      const evo = evolutionDoChip(evoBase, chip);
      if (await estadoDoChip(evo) === 'open') return evo.instanceName;
    }
  } catch (e) {
    console.warn('[frota] Falha ao escolher chip para consulta:', e?.message);
  }
  return '';
}

export async function salvarFrota(supabase, frota) {
  const { error } = await supabase.from('config').upsert({ chave: CHAVE_FROTA, valor: normalizarFrota(frota), updated_at: new Date().toISOString() });
  if (error) throw new Error('Falha ao salvar a frota de chips.');
}

export async function lerUsoDoDia(supabase, chips, dia = diaBr()) {
  const uso = {};
  if (!chips.length) return uso;
  const chaves = chips.map((c) => chaveUso(c.id, dia));
  const { data } = await supabase.from('config').select('chave, valor').in('chave', chaves);
  for (const linha of data || []) {
    const id = String(linha.chave).slice('frota_uso_'.length).split('_')[0];
    uso[id] = Number(linha?.valor?.enviados) || 0;
  }
  return uso;
}

// Contador aproximado: duas mensagens no mesmo milissegundo podem contar como uma. Serve de teto de
// segurança contra rajada, não de cobrança — não justifica uma transação a cada envio.
async function somarUso(supabase, chipId, dia = diaBr()) {
  try {
    const chave = chaveUso(chipId, dia);
    const { data } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
    const enviados = (Number(data?.valor?.enviados) || 0) + 1;
    await supabase.from('config').upsert({ chave, valor: { enviados }, updated_at: new Date().toISOString() });
  } catch (e) {
    console.warn('[frota] Não deu para somar o uso do chip:', e?.message);
  }
}

async function lerRegistroDoCliente(supabase, telefone) {
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', chaveCliente(telefone)).maybeSingle();
    return data?.valor || null;
  } catch (e) {
    return null;
  }
}

export async function lerVinculo(supabase, telefone) {
  return String((await lerRegistroDoCliente(supabase, telefone))?.chipId || '');
}

/**
 * O cliente escreveu para ESTE chip (e para o número que está nele agora) nas últimas 24 h?
 * Ter vínculo não basta: o vínculo nasce quando o site só MOSTRA o link do chip, sem o cliente
 * mandar nada — foi assim que o aviso de ajuste pago puxou conversa em 22/12/2026.
 */
export function conversaAbertaNoChip(registro, chip, agora = Date.now()) {
  const em = Date.parse(registro?.clienteEscreveuEm || '');
  if (!chip?.id || Number.isNaN(em) || agora - em >= JANELA_CONVERSA_MS) return false;
  // Registro antigo não tem escreveuChipId: nele, chipId é o chip em que o cliente escreveu.
  if ((registro.escreveuChipId || registro.chipId) !== chip.id) return false;
  const troca = Date.parse(chip.numeroTrocadoEm || '');
  return Number.isNaN(troca) || em > troca;
}

/** Chip ligado em que o cliente tem conversa aberta agora, ou null. */
async function chipDaConversa(supabase, frota, telefone) {
  const registro = await lerRegistroDoCliente(supabase, telefone);
  return frota.chips.find((c) => c.ligado && conversaAbertaNoChip(registro, c)) || null;
}

export async function gravarVinculo(supabase, telefone, chipId) {
  try {
    // Mantém quando e em qual chip o cliente escreveu: mostrar um link não apaga a conversa dele.
    const antes = await lerRegistroDoCliente(supabase, telefone);
    const conversa = antes?.clienteEscreveuEm
      ? { clienteEscreveuEm: antes.clienteEscreveuEm, escreveuChipId: antes.escreveuChipId || antes.chipId }
      : {};
    await supabase.from('config').upsert({ chave: chaveCliente(telefone), valor: { ...conversa, chipId, at: new Date().toISOString() }, updated_at: new Date().toISOString() });
  } catch (e) {
    console.warn('[frota] Não deu para gravar a que chip o cliente pertence:', e?.message);
  }
}

// A Evolution pode avisar no webhook, como "fromMe", a mensagem que o PRÓPRIO robô mandou. Sem
// distinguir, cada resposta da IA pausaria a IA (o webhook entende fromMe como "o dono assumiu").
// Guardamos os ids das últimas mensagens do robô por cliente.
function chaveEco(telefone) {
  return `frota_eco_${telefoneCanonico(telefone)}`;
}

async function anotarEco(supabase, telefone, idMensagem) {
  if (!idMensagem) return;
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', chaveEco(telefone)).maybeSingle();
    const ids = [idMensagem, ...(Array.isArray(data?.valor?.ids) ? data.valor.ids : [])].slice(0, 15);
    await supabase.from('config').upsert({ chave: chaveEco(telefone), valor: { ids }, updated_at: new Date().toISOString() });
  } catch (e) {
    console.warn('[frota] Não deu para anotar a mensagem do robô:', e?.message);
  }
}

export const WEBHOOK_VERSAO = 2;
// MESSAGES_UPDATE traz a confirmação de entrega/leitura (saúde do chip); CONNECTION_UPDATE traz a
// queda e o motivo (403 = banido).
const EVENTOS_WEBHOOK = ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE'];

/** Aponta o webhook do chip para o site (formato da Evolution v2 e, se recusar, o da v1). */
export async function definirWebhookDoChip(evo, webhookUrl) {
  let wh = await chamar(evo, `/webhook/set/${evo.instanceName}`, {
    body: { webhook: { enabled: true, url: webhookUrl, byEvents: false, base64: false, events: EVENTOS_WEBHOOK } },
  });
  if (!wh.ok) {
    wh = await chamar(evo, `/webhook/set/${evo.instanceName}`, {
      body: { enabled: true, url: webhookUrl, webhook_by_events: false, webhook_base64: false, events: EVENTOS_WEBHOOK },
    });
  }
  return wh;
}

/** Esta mensagem "fromMe" foi o robô que mandou? */
export async function foiORobo(supabase, telefone, idMensagem) {
  if (!idMensagem) return false;
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', chaveEco(telefone)).maybeSingle();
    return Array.isArray(data?.valor?.ids) && data.valor.ids.includes(idMensagem);
  } catch (e) {
    return false;
  }
}

async function enviarTextoNoChip(evo, telefone, texto) {
  let erro = '';
  for (const numero of variantesDoNumero(telefone)) {
    try {
      const delay = Math.min(tempoDigitando(texto), 3500);
      // Sem a prévia gigante do link (imagem + título do site): parece mensagem de gente, não de robô.
      const r = await chamar(evo, `/message/sendText/${evo.instanceName}`, { body: { number: numero, text: texto, delay, linkPreview: false }, timeoutMs: 14000 + delay });
      if (r.ok) return { ok: true, numero, idMensagem: String(r.json?.key?.id || '') };
      erro = String(r.json?.response?.message || r.json?.message || `HTTP ${r.status}`).slice(0, 200);
    } catch (e) {
      erro = e?.message || 'falha de rede';
    }
  }
  return { ok: false, erro };
}

/**
 * Manda um texto para o cliente pela frota.
 * @param {object} env
 * @param {string} telefone
 * @param {string} texto
 * @param {{evoBase: {baseUrl: string, token: string}}} opcoes endereço e chave global da Evolution
 * @returns {Promise<{success: boolean, provider?: string, chipId?: string, phoneUsed?: string, error?: string, semFrota?: boolean}>}
 *   `semFrota: true` quando não há chip ligado — quem chama segue com o fluxo antigo.
 */
/**
 * Regra de ouro dos chips (21/12/2026, depois que 2 chips foram restritos por "puxar conversa"):
 * chip NUNCA começa conversa. Só manda para quem escreveu para ele nas últimas 24 h — ou para o
 * dono, que manda um "oi" para cada chip ao conectar. O resto (avisos de prévia e pagamento) é
 * da API oficial.
 */
export async function podeMandarPeloChip(env, telefone) {
  const alvo = telefoneCanonico(telefone);
  if (alvo && alvo === telefoneCanonico(numeroDoDono(env))) return true;
  return clienteEmConversa(env, telefone);
}

export async function enviarPelaFrota(env, telefone, texto, { evoBase } = {}) {
  if (!evoBase?.baseUrl || !evoBase?.token) return { success: false, semFrota: true, error: 'Evolution não configurada.' };
  if (!(await podeMandarPeloChip(env, telefone))) {
    return { success: false, semFrota: true, soResponde: true, error: 'Chip só responde: o cliente não escreveu para nenhum chip nas últimas 24 h.' };
  }
  let ctx;
  try {
    ctx = await carregarFrota(env);
  } catch (e) {
    return { success: false, semFrota: true, error: e.message };
  }
  const { supabase, frota } = ctx;
  let ligados = frota.chips.filter((c) => c.ligado);
  if (!supabase || !ligados.length) return { success: false, semFrota: true, error: 'Nenhum chip ligado na frota.' };
  // Cliente: só pelo chip em que ele escreveu. Passar para outro chip seria puxar conversa.
  if (telefoneCanonico(telefone) !== telefoneCanonico(numeroDoDono(env))) {
    const chip = await chipDaConversa(supabase, frota, telefone);
    if (!chip) return { success: false, semFrota: true, soResponde: true, error: 'O chip em que o cliente escreveu não está mais disponível.' };
    ligados = [chip];
  }

  const estados = {};
  await Promise.all(ligados.map(async (c) => { estados[c.id] = await estadoDoChip(evolutionDoChip(evoBase, c)); }));
  const [uso, vinculoChipId] = await Promise.all([lerUsoDoDia(supabase, ligados), lerVinculo(supabase, telefone)]);
  const ordem = ordemDosChips({ chips: ligados, estados, uso, vinculoChipId });
  if (!ordem.length) return { success: false, error: 'Todos os chips da frota estão desconectados ou no limite do dia.' };

  const erros = [];
  for (const chip of ordem) {
    const evo = evolutionDoChip(evoBase, chip);
    const r = await enviarTextoNoChip(evo, telefone, texto);
    if (r.ok) {
      await Promise.all([
        somarUso(supabase, chip.id),
        somarSinal(supabase, chip.id, 'enviados'),
        chip.id !== vinculoChipId ? gravarVinculo(supabase, telefone, chip.id) : null,
        anotarEco(supabase, telefone, r.idMensagem),
      ]);
      return { success: true, provider: 'frota', chipId: chip.id, phoneUsed: r.numero };
    }
    marcarCaido(evo);
    await somarSinal(supabase, chip.id, 'falhas');
    erros.push(`${chip.apelido}: ${r.erro}`);
    console.warn(`[frota] Chip ${chip.apelido} não conseguiu enviar; tentando o próximo.`);
  }
  return { success: false, error: `frota: ${erros.join(' | ')}` };
}

/**
 * O número ADM (suporte do painel) só atende quando não há nenhum outro chip conectado (decisão do
 * dono em 22/12/2026) — mesmo que ele também esteja cadastrado como chip.
 */
export function semOAdm(chips, numeroAdm) {
  const adm = telefoneCanonico(numeroAdm);
  const outros = chips.filter((c) => telefoneCanonico(c.numero) !== adm);
  return adm && outros.length ? outros : chips;
}

async function lerNumeroAdm(env) {
  const cfg = await lerConfigSite(env).catch(() => null);
  return normalizarNumeroWhatsapp(cfg?.whatsappSuporte) || WHATSAPP_SUPORTE_PADRAO;
}

/**
 * Qual chip atende este cliente agora (para o botão "Receber pelo WhatsApp" e para respostas).
 * Grava o vínculo quando ele ainda não tinha chip.
 */
export async function chipDoCliente(env, telefone, { evoBase } = {}) {
  const { supabase, frota } = await carregarFrota(env);
  const ligados = frota.chips.filter((c) => c.ligado && c.numero);
  if (!supabase || !ligados.length || !evoBase?.baseUrl) return null;
  const estados = {};
  await Promise.all(ligados.map(async (c) => { estados[c.id] = await estadoDoChip(evolutionDoChip(evoBase, c)); }));
  const [uso, vinculoChipId, adm] = await Promise.all([lerUsoDoDia(supabase, ligados), telefone ? lerVinculo(supabase, telefone) : '', lerNumeroAdm(env)]);
  const [chip] = semOAdm(ordemDosChips({ chips: ligados, estados, uso, vinculoChipId }), adm);
  if (!chip) return null;
  if (telefone && chip.id !== vinculoChipId) await gravarVinculo(supabase, telefone, chip.id);
  return chip;
}

// ---------- Conexão (painel) ----------

/** Cria a instância do chip (se faltar), aponta o webhook e devolve o QR code. */
export async function conectarChip({ supabase, frota }, chip, evoBase, webhookUrl) {
  const evo = evolutionDoChip(evoBase, chip);
  let estado = await estadoDoChip(evo, { usarCache: false });
  let qr = null;

  if (estado === 'inexistente') {
    const criada = await chamar(evo, '/instance/create', {
      chave: evo.chaveGlobal,
      body: { instanceName: evo.instanceName, integration: 'WHATSAPP-BAILEYS', qrcode: true },
      timeoutMs: 20000,
    });
    if (!criada.ok) {
      return { ok: false, erro: criada.status === 401 || criada.status === 403
        ? 'A chave da Evolution salva no site não tem permissão para criar instâncias.'
        : `A Evolution recusou a criação do chip (HTTP ${criada.status}).` };
    }
    const token = typeof criada.json?.hash === 'string' ? criada.json.hash : criada.json?.hash?.apikey;
    if (token) {
      const alvo = frota.chips.find((c) => c.id === chip.id);
      if (alvo) alvo.apiKey = token;
      await salvarFrota(supabase, frota);
      evo.apiKey = token;
    }
    qr = criada.json?.qrcode?.base64 || null;
    estado = 'connecting';
  }

  const wh = await definirWebhookDoChip(evo, webhookUrl);

  if (estado !== 'open' && !qr) {
    const con = await chamar(evo, `/instance/connect/${evo.instanceName}`, { method: 'GET' });
    qr = con.json?.base64 || con.json?.qrcode?.base64 || null;
  }
  estadosEmCache.delete(evo.instanceName);
  return { ok: true, estado, qr, webhookOk: wh.ok };
}

/** Número que o chip usa (depois de conectado), para montar o link wa.me. */
export async function numeroDoChip(evo) {
  try {
    const r = await chamar(evo, `/instance/fetchInstances?instanceName=${encodeURIComponent(evo.instanceName)}`, { method: 'GET', chave: evo.chaveGlobal, timeoutMs: 8000 });
    const item = Array.isArray(r.json) ? r.json[0] : r.json;
    const jid = item?.ownerJid || item?.instance?.owner || item?.owner || '';
    return String(jid).split(/[:@]/)[0].replace(/\D/g, '');
  } catch (e) {
    return '';
  }
}

/**
 * Guarda no cadastro o número que está conectado de verdade. Ler o QR com outro chip mantinha o
 * número antigo, e o site mandava os clientes para o aparelho desconectado (22/12/2026).
 * @returns {boolean} mudou (quem chama salva a frota)
 */
export function anotarNumero(chip, numero, agora = new Date()) {
  if (!numero || telefoneCanonico(numero) === telefoneCanonico(chip.numero)) return false;
  if (chip.numero) chip.numeroTrocadoEm = agora.toISOString();
  chip.numero = numero;
  return true;
}

export async function removerInstancia(evo) {
  try {
    await chamar(evo, `/instance/logout/${evo.instanceName}`, { method: 'DELETE', timeoutMs: 10000 });
  } catch (e) { /* já desconectado */ }
  try {
    await chamar(evo, `/instance/delete/${evo.instanceName}`, { method: 'DELETE', chave: evo.chaveGlobal, timeoutMs: 10000 });
  } catch (e) {
    console.warn('[frota] Não deu para apagar a instância na Evolution:', e?.message);
  }
  estadosEmCache.delete(evo.instanceName);
}

/**
 * Resposta dentro de uma conversa (o cliente escreveu para o chip): sai pelo chip a que ele
 * pertence, se esse chip estiver ligado e conectado. Não conta no teto do dia nem troca de chip —
 * resposta a quem chamou é o envio de menor risco, e pular de número no meio da conversa confunde.
 * @returns {Promise<{success: boolean, provider?: string, chipId?: string, phoneUsed?: string, error?: string, semChip?: boolean}>}
 *   `semChip: true` quando o cliente não tem chip disponível — quem chama tenta a API oficial (se a reserva estiver ligada).
 */
export async function responderPeloChip(env, telefone, texto, { evoBase } = {}) {
  if (!evoBase?.baseUrl || !evoBase?.token) return { success: false, semChip: true };
  try {
    const { supabase, frota } = await carregarFrota(env);
    if (!supabase) return { success: false, semChip: true };
    const chip = await chipDaConversa(supabase, frota, telefone);
    if (!chip) return { success: false, semChip: true };
    const evo = evolutionDoChip(evoBase, chip);
    if ((await estadoDoChip(evo)) !== 'open') return { success: false, semChip: true };
    const r = await enviarTextoNoChip(evo, telefone, texto);
    if (r.ok) {
      await anotarEco(supabase, telefone, r.idMensagem);
      return { success: true, provider: 'frota', chipId: chip.id, phoneUsed: r.numero };
    }
    marcarCaido(evo);
    return { success: false, semChip: true, error: r.erro };
  } catch (e) {
    return { success: false, semChip: true, error: e?.message };
  }
}

/** Corpo da Evolution para cada tipo de anexo que o robô manda. */
export function corpoDaMidia(numero, { tipo, url, fileName, caption, mimetype }) {
  if (tipo === 'audio') return { caminho: 'sendWhatsAppAudio', body: { number: numero, audio: url, delay: tempoGravando() } };
  if (tipo === 'imagem') {
    return { caminho: 'sendMedia', body: { number: numero, mediatype: 'image', mimetype: mimetype || 'image/jpeg', media: url, fileName: fileName || 'imagem.jpg', caption: caption || '' } };
  }
  if (tipo === 'video') {
    return { caminho: 'sendMedia', body: { number: numero, mediatype: 'video', mimetype: 'video/mp4', media: url, fileName: fileName || 'video.mp4', caption: caption || '', delay: tempoAnexo() } };
  }
  return { caminho: 'sendMedia', body: { number: numero, mediatype: 'document', mimetype: mimetype || 'audio/mpeg', media: url, fileName: fileName || 'musica.mp3', caption: caption || '', delay: tempoAnexo() } };
}

/**
 * Baixa (em base64) a foto ou o PDF que o cliente mandou para um chip — ex.: o comprovante do Pix.
 * Devolve null se não der.
 */
export async function baixarMidiaRecebida(env, chipId, dados, { evoBase } = {}) {
  try {
    if (!evoBase?.baseUrl || !dados?.key) return null;
    const { frota } = await carregarFrota(env);
    const chip = frota.chips.find((c) => c.id === chipId);
    if (!chip) return null;
    const evo = evolutionDoChip(evoBase, chip);
    const r = await chamar(evo, `/chat/getBase64FromMediaMessage/${evo.instanceName}`, {
      body: { message: { key: dados.key, message: dados.message }, convertToMp4: false },
      timeoutMs: 20000,
    });
    const base64 = String(r.json?.base64 || '').replace(/^data:[^,]+,/, '');
    if (!r.ok || !base64) return null;
    const m = dados.message || {};
    const mimetype = String(r.json?.mimetype || m.imageMessage?.mimetype || m.documentMessage?.mimetype || 'image/jpeg').split(';')[0].trim();
    return { base64, mimetype };
  } catch (e) {
    console.warn('[frota] Não deu para baixar a mídia recebida:', e?.message);
    return null;
  }
}

/**
 * Manda texto ou mídia por um chip ESPECÍFICO (ex.: o comprovante para o dono, pelo mesmo chip em
 * que o cliente mandou — assim a resposta do dono cai na conversa certa). Nunca lança.
 */
export async function enviarPeloChipId(env, chipId, telefone, { texto = '', midia = null } = {}, { evoBase } = {}) {
  try {
    if (!evoBase?.baseUrl) return { success: false, semChip: true };
    const { supabase, frota } = await carregarFrota(env);
    const chip = frota.chips.find((c) => c.id === chipId && c.ligado);
    if (!chip) return { success: false, semChip: true };
    const evo = evolutionDoChip(evoBase, chip);
    if ((await estadoDoChip(evo)) !== 'open') return { success: false, semChip: true };
    if (texto) {
      const r = await enviarTextoNoChip(evo, telefone, texto);
      if (r.ok && supabase) await anotarEco(supabase, telefone, r.idMensagem);
      return r.ok ? { success: true, chipId } : { success: false, error: r.erro };
    }
    if (midia?.url) {
      for (const numero of variantesDoNumero(telefone)) {
        const { caminho, body } = corpoDaMidia(numero, midia);
        const r = await chamar(evo, `/message/${caminho}/${evo.instanceName}`, { body, timeoutMs: 30000 });
        if (r.ok) {
          if (supabase) await anotarEco(supabase, telefone, String(r.json?.key?.id || ''));
          return { success: true, chipId };
        }
      }
    }
    return { success: false, error: 'não saiu' };
  } catch (e) {
    return { success: false, error: e?.message };
  }
}

/**
 * Manda um anexo (música em áudio, MP3 em documento ou vídeo) na conversa que o cliente abriu, pelo
 * chip dele. Mesmas regras de responderPeloChip: não troca de chip nem conta no teto do dia.
 * @param {{tipo: 'audio'|'documento'|'video', url: string, fileName?: string, caption?: string}} midia
 */
export async function responderMidiaPeloChip(env, telefone, midia, { evoBase } = {}) {
  if (!evoBase?.baseUrl || !evoBase?.token || !midia?.url) return { success: false, semChip: true };
  try {
    const { supabase, frota } = await carregarFrota(env);
    if (!supabase) return { success: false, semChip: true };
    const chip = await chipDaConversa(supabase, frota, telefone);
    if (!chip) return { success: false, semChip: true };
    const evo = evolutionDoChip(evoBase, chip);
    if ((await estadoDoChip(evo)) !== 'open') return { success: false, semChip: true };
    let erro = '';
    for (const numero of variantesDoNumero(telefone)) {
      const { caminho, body } = corpoDaMidia(numero, midia);
      const r = await chamar(evo, `/message/${caminho}/${evo.instanceName}`, { body, timeoutMs: 50000 });
      if (r.ok) {
        await anotarEco(supabase, telefone, String(r.json?.key?.id || ''));
        return { success: true, provider: 'frota', chipId: chip.id };
      }
      erro = String(r.json?.response?.message || r.json?.message || `HTTP ${r.status}`).slice(0, 200);
    }
    return { success: false, error: erro };
  } catch (e) {
    return { success: false, error: e?.message };
  }
}

/** Presença ("digitando…") pelo chip do cliente, quando ele tem um. Devolve false se não tem. */
export async function presencaPeloChip(env, telefone, presenca, { evoBase } = {}) {
  try {
    const { supabase, frota } = await carregarFrota(env);
    if (!supabase || !evoBase?.baseUrl) return false;
    const chip = await chipDaConversa(supabase, frota, telefone);
    if (!chip) return false;
    const evo = evolutionDoChip(evoBase, chip);
    const [numero] = variantesDoNumero(telefone);
    if (!numero) return false;
    await chamar(evo, `/chat/sendPresence/${evo.instanceName}`, { body: { number: numero, presence: presenca, delay: 1200 }, timeoutMs: 4000 }).catch(() => {});
    return true;
  } catch (e) {
    return false;
  }
}

// ---------- Fila: dar tempo de o cliente chamar primeiro ----------
//
// Escrever primeiro para quem nunca falou com o número é o que mais derruba chip. Por isso o aviso de
// "música pronta" / "pagamento aprovado" não sai na hora: entra numa fila e o site mostra o botão
// "Receber pelo WhatsApp" (abre conversa com o chip do cliente). Se o cliente chamar, o aviso sai
// como RESPOSTA na conversa que ele abriu. Se não chamar em ESPERA_CLIENTE_MS, o agendador
// (/api/cron/recover, a cada 15 min) manda assim mesmo. Decisão do dono em 17/12/2026 ("os dois").

export const ESPERA_CLIENTE_MS = 10 * 60 * 1000;
const PREFIXO_FILA = 'frota_fila_';

export function chaveFila(telefone, tipo) {
  return `${PREFIXO_FILA}${telefoneCanonico(telefone)}_${tipo}`;
}

/**
 * A frota tem algum chip ligado E conectado? Só então vale segurar o aviso esperando o cliente chamar —
 * com a frota toda fora, o aviso sai na hora pela reserva em vez de ficar parado na fila.
 */
export async function frotaAtiva(env, evoBase) {
  try {
    const { supabase, frota } = await carregarFrota(env);
    const ligados = frota.chips.filter((c) => c.ligado && c.numero);
    if (!supabase || !ligados.length || !evoBase?.baseUrl) return false;
    for (const c of ligados) {
      if ((await estadoDoChip(evolutionDoChip(evoBase, c))) === 'open') return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

/** O cliente escreveu para um chip nas últimas 24 h? (então mandar agora é resposta, não abordagem) */
export async function clienteEmConversa(env, telefone) {
  const supabase = getSupabaseEdge(env);
  if (!supabase) return false;
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', chaveCliente(telefone)).maybeSingle();
    const em = Date.parse(data?.valor?.clienteEscreveuEm || '');
    return !Number.isNaN(em) && Date.now() - em < JANELA_CONVERSA_MS;
  } catch (e) {
    return false;
  }
}

/** Chamado pelo webhook do chip: este cliente pertence a este chip e acabou de escrever. */
export async function registrarClienteEscreveu(supabase, telefone, chipId) {
  try {
    await supabase.from('config').upsert({
      chave: chaveCliente(telefone),
      valor: { chipId, escreveuChipId: chipId, at: new Date().toISOString(), clienteEscreveuEm: new Date().toISOString() },
      updated_at: new Date().toISOString(),
    });
  } catch (e) {
    console.warn('[frota] Não deu para registrar a mensagem do cliente:', e?.message);
  }
}

/**
 * Põe o aviso na fila. `cloud` guarda o que for preciso para a API oficial mandar o template, caso
 * chips e Evolution falhem quando a fila for processada.
 */
export async function enfileirarAviso(env, telefone, { tipo, textoFrota, textoEvolution, cloud, audios = [], linksReserva = '', textoDepois = '' }) {
  const supabase = getSupabaseEdge(env);
  if (!supabase) return false;
  const agora = Date.now();
  try {
    // Pagamento aprovado já leva o link da música: o "ficou pronta" pendente vira redundante.
    if (tipo === 'payment') await supabase.from('config').delete().eq('chave', chaveFila(telefone, 'music_ready'));
    const { error } = await supabase.from('config').upsert({
      chave: chaveFila(telefone, tipo),
      valor: {
        telefone: telefoneCanonico(telefone),
        tipo, textoFrota, textoEvolution, cloud, audios, linksReserva, textoDepois,
        criadoEm: new Date(agora).toISOString(),
        enviarEm: new Date(agora + ESPERA_CLIENTE_MS).toISOString(),
      },
      updated_at: new Date(agora).toISOString(),
    });
    return !error;
  } catch (e) {
    console.warn('[frota] Não deu para pôr o aviso na fila:', e?.message);
    return false;
  }
}

export async function avisosNaFila(supabase, { telefone = '', soVencidos = false, limite = 30 } = {}) {
  const padrao = telefone ? `${PREFIXO_FILA}${telefoneCanonico(telefone)}_%` : `${PREFIXO_FILA}%`;
  const { data, error } = await supabase.from('config').select('chave, valor').like('chave', padrao).limit(limite);
  if (error) return [];
  const agora = Date.now();
  return (data || [])
    .filter((l) => l?.valor?.telefone && l?.valor?.textoFrota)
    .filter((l) => !soVencidos || Date.parse(l.valor.enviarEm || '') <= agora)
    .sort((a, b) => (a.valor.tipo === 'music_ready' ? -1 : 1) - (b.valor.tipo === 'music_ready' ? -1 : 1));
}

export async function tirarDaFila(supabase, chave) {
  try {
    await supabase.from('config').delete().eq('chave', chave);
  } catch (e) {
    console.warn('[frota] Não deu para tirar o aviso da fila:', e?.message);
  }
}

/**
 * Link do WhatsApp de atendimento: um dos números conectados da frota (o do cliente, se ele já tem
 * um; senão o menos usado do dia — assim os atendimentos vão rodando entre os números). Sem nenhum
 * conectado, devolve '' e quem chama usa o número de suporte do painel.
 */
/**
 * Link wa.me para o atendimento humano (/whatsapp?direto=1).
 * Sempre distribui os atendimentos entre TODOS os chips ligados, conectados e sem problema
 * (nunca cai sempre no primeiro da lista e nunca manda para chip desconectado/banido).
 */
export async function linkDeAtendimento(env, { telefone = '', texto = '' } = {}) {
  try {
    const { getEvolutionConfig } = await import('./whatsapp.js');
    const evoBase = await getEvolutionConfig(env);
    const { supabase, frota } = await carregarFrota(env);
    const ligados = frota.chips.filter((c) => c.ligado && !c.problema);
    if (!supabase || !ligados.length || !evoBase?.baseUrl) return '';

    const estados = {};
    let mudou = false;
    const [adm] = await Promise.all([lerNumeroAdm(env), ...ligados.map(async (c) => {
      const evo = evolutionDoChip(evoBase, c);
      // Sem cache no redirecionamento de suporte: se um chip caiu agora, já sai do rodízio na hora.
      const [estado, numero] = await Promise.all([estadoDoChip(evo, { usarCache: false }), numeroDoChip(evo)]);
      estados[c.id] = estado;
      if (estado === 'open' && anotarNumero(c, numero)) mudou = true;
    })]);
    if (mudou) await salvarFrota(supabase, frota).catch((e) => console.warn('[frota] Não deu para salvar o número do chip:', e?.message));
    const ativos = semOAdm(ligados.filter((c) => estados[c.id] === 'open' && c.numero), adm);
    if (!ativos.length) return '';

    let chip = null;
    if (telefone) {
      const vinculo = await lerVinculo(supabase, telefone);
      chip = ativos.find((c) => c.id === vinculo) || null;
    }

    if (!chip) {
      if (ativos.length === 1) {
        chip = ativos[0];
      } else {
        // Rodízio real (round-robin) entre os chips ativos usando contador na tabela config.
        let idx = Math.floor(Math.random() * ativos.length);
        try {
          const chave = 'frota_suporte_idx';
          const { data } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
          const atual = Number(data?.valor?.idx);
          if (Number.isFinite(atual) && atual >= 0) idx = (atual + 1) % ativos.length;
          await supabase.from('config').upsert({
            chave,
            valor: { idx, em: new Date().toISOString() },
            updated_at: new Date().toISOString(),
          });
        } catch (err) {
          // Mantém escolha aleatória equilibrada se o contador falhar.
        }
        chip = ativos[idx];
      }
      if (telefone && chip) await gravarVinculo(supabase, telefone, chip.id);
    }

    if (!chip?.numero) return '';
    return `https://wa.me/${chip.numero}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
  } catch (e) {
    console.warn('[frota] Sem link de atendimento pela frota:', e?.message);
    return '';
  }
}
