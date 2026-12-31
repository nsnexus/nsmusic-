// Resposta automática no Direct do Instagram e no Messenger da Página (pedido do dono, 13/12/2026).
//
// O robô NÃO atende pela DM: ele só manda o link do site (para criar a música) e o WhatsApp de
// suporte (para quem já fez pedido ou precisa de ajuda), para a mensagem não ficar sem resposta
// quando o dono não vê o Direct. Texto fixo, sem IA.
//
// Exceção (31/12/2026): quem chega dizendo que "promete R$ 9 e cobra R$ 39" recebe um texto próprio
// (`MENSAGEM_PRECO`), porque muita gente faz o pedido em outra plataforma e pensa que é a NS Music.
//
// Roda de carona no agendador do /api/cron/recover (a cada 15 min), como os comentários.
//
// Travas:
//   - só conversa em que a ÚLTIMA mensagem é do cliente, feita depois de ligar a automação e dentro
//     da janela de 24 h da Meta (fora dela a Meta recusa a resposta);
//   - se a Página/o perfil (o dono na mão ou o próprio robô) mandou mensagem naquela conversa nas
//     últimas 24 h, o robô fica quieto: não atropela conversa que o dono já está tocando e não
//     repete o aviso a cada mensagem do cliente;
//   - o estado (`respondidas`) guarda quando cada conversa recebeu o aviso, como segunda garantia;
//   - teto de respostas por passada.
//
// Guardado na tabela `config` do Supabase, em `meta_dm_automation` (o que o dono liga no painel) e
// `meta_dm_automation_state` (o que o robô anota). O token é o mesmo da automação de comentários.

import { carregarContexto } from './instagramAutomacao.js';
import { listarPaginas, escolherPagina } from './facebookGraph.js';
import { listarConversas, enviarDm } from './metaDm.js';
import { explicarErroMeta } from './instagramGraph.js';
import { LINK_ATENDIMENTO } from './configSite.js';
import { DOMINIO_CANONICO } from './siteUrl.js';
import { SKU_PRICES } from './pricing.js';

export const CHAVE_CONFIG_DM = 'meta_dm_automation';
export const CHAVE_ESTADO_DM = 'meta_dm_automation_state';

const DIA_MS = 24 * 3600 * 1000;
// A Meta aceita resposta até 24 h depois da última mensagem do cliente; a margem evita a recusa.
const JANELA_MS = 23 * 3600 * 1000;
const MAX_RESPONDIDAS = 2000;
const MAX_HISTORICO = 80;
const MAX_POR_EXECUCAO = 15;

const SITE = DOMINIO_CANONICO.replace(/^https?:\/\//, '');

export const MENSAGEM_PADRAO = `Oi! 😊 Aqui é da NS Music 🎵

Para criar a sua música personalizada, é só entrar no site: {site}
A música sai por {preco} e você ouve a prévia antes de pagar.

Já fez seu pedido ou precisa de ajuda? Chama a gente no WhatsApp: {whatsapp}`;

export const MENSAGEM_PRECO = `Oi! 😊 Aqui é da NS Music 🎵

Aqui, somente a música custa {preco}, e você ouve a prévia antes de pagar.

Se te cobraram mais que isso só pela música, foi em outra plataforma. A nossa é esta: {site}

No nosso site, valor maior é só nos pacotes opcionais, com vídeo e outros extras. É só escolher a opção de {preco}.

Ficou com dúvida? Chama a gente no WhatsApp: {whatsapp}`;

const RE_PEDIDO_PAGO = /\b(paguei|comprei)\b|n[aã]o\s+(recebi|chegou|veio)|cad[eê]|reembolso|estorno/i;
const RE_CONTRASTE = /\b(mas|por[eé]m|s[oó]\s+que|promet\w*|an[uú]nci\w*|propaganda|cobr\w*|pagar|mentir\w*|engan\w*|golpe|era|dizia|diz|fala\w*)\b/i;
const RE_VALOR_DIFERENTE = /(valor|pre[cç]o)\s+(\S+\s+){0,3}(diferente|errado|maior|mais\s+caro)|(outro|n[aã]o\s+[eé]\s+(esse|este|o\s+mesmo))\s+(valor|pre[cç]o)|n[aã]o\s+(custa|era|[eé])\s+(r\$\s*)?(9|nove)\b/i;

/**
 * O cliente está dizendo que o preço é maior que o prometido? Quem já pagou fica de fora: esse
 * precisa do suporte, não de explicação de preço.
 */
export function reclamaDePrecoMaior(texto) {
  const t = String(texto || '');
  if (!t.trim() || RE_PEDIDO_PAGO.test(t)) return false;
  if (RE_VALOR_DIFERENTE.test(t)) return true;
  if (!RE_CONTRASTE.test(t)) return false;
  const valores = [...t.matchAll(/r\$\s*(\d{1,3}(?:[.,]\d{2})?)|\b(\d{1,3}(?:[.,]\d{2})?)\s*(?:reais|real|conto)|\b(\d{2,3}[.,]\d{2})\b/gi)]
    .map((m) => Number((m[1] || m[2] || m[3]).replace(',', '.')));
  return valores.some((v) => v > SKU_PRICES.audio_only + 0.01);
}

export function configPadraoDm() {
  return {
    instagramLigado: false,
    instagramLigadoEm: null,
    facebookLigado: false,
    facebookLigadoEm: null,
    mensagem: MENSAGEM_PADRAO,
  };
}

export function normalizarConfigDm(valor) {
  const base = configPadraoDm();
  const v = valor && typeof valor === 'object' ? valor : {};
  return {
    instagramLigado: v.instagramLigado === true,
    instagramLigadoEm: typeof v.instagramLigadoEm === 'string' ? v.instagramLigadoEm : null,
    facebookLigado: v.facebookLigado === true,
    facebookLigadoEm: typeof v.facebookLigadoEm === 'string' ? v.facebookLigadoEm : null,
    mensagem: typeof v.mensagem === 'string' && v.mensagem.trim() ? v.mensagem.trim().slice(0, 900) : base.mensagem,
  };
}

/** Troca {site}, {whatsapp} e {preco} pelos valores de hoje. */
export function montarMensagemDm(modelo) {
  const preco = `R$ ${Number(SKU_PRICES.audio_only).toFixed(2).replace('.', ',')}`;
  return String(modelo || MENSAGEM_PADRAO)
    .replaceAll('{site}', SITE)
    .replaceAll('{whatsapp}', LINK_ATENDIMENTO)
    .replaceAll('{preco}', preco)
    .slice(0, 1000);
}

/**
 * Escolhe as conversas que devem receber o aviso. `proprios` = IDs da Página e do perfil do
 * Instagram (mensagens deles contam como "já respondido").
 * Devolve [{ conversaId, destinatarioId, usuario, texto, em, textoRecente }].
 */
export function selecionarConversasDm(conversas, { proprios = [], desdeIso = null, respondidas = {}, agora = Date.now() } = {}) {
  const nossos = new Set(proprios.filter(Boolean).map(String));
  const desde = desdeIso ? Date.parse(desdeIso) : NaN;
  const saida = [];
  for (const c of conversas || []) {
    const msgs = [...(c.mensagens || [])]
      .filter((m) => m.em && !Number.isNaN(Date.parse(m.em)))
      .sort((a, b) => Date.parse(b.em) - Date.parse(a.em));
    const ultima = msgs[0];
    if (!ultima || !ultima.deId || nossos.has(ultima.deId)) continue;
    const emUltima = Date.parse(ultima.em);
    if (!Number.isNaN(desde) && emUltima <= desde) continue;
    if (agora - emUltima > JANELA_MS) continue;
    const nossaRecente = msgs.some((m) => nossos.has(m.deId) && agora - Date.parse(m.em) < DIA_MS);
    if (nossaRecente) continue;
    const jaAvisada = respondidas[c.id] ? Date.parse(respondidas[c.id]) : NaN;
    if (!Number.isNaN(jaAvisada) && agora - jaAvisada < DIA_MS) continue;
    // As pessoas quebram a frase em várias mensagens: junta as do cliente nas últimas 24 h.
    const textoRecente = msgs.filter((m) => !nossos.has(m.deId) && agora - Date.parse(m.em) < DIA_MS)
      .reverse().map((m) => m.texto || '').join(' ').trim();
    saida.push({ conversaId: c.id, destinatarioId: ultima.deId, usuario: ultima.deUsuario, texto: ultima.texto, em: ultima.em, textoRecente });
  }
  return saida;
}

export function podarRespondidas(respondidas, agora = Date.now(), max = MAX_RESPONDIDAS) {
  const entradas = Object.entries(respondidas || {})
    .filter(([, iso]) => agora - Date.parse(iso) < 7 * DIA_MS)
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
    .slice(0, max);
  return Object.fromEntries(entradas);
}

async function lerChave(supabase, chave) {
  const { data, error } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
  if (error) throw new Error(`Falha ao ler a configuração (${chave}).`);
  return data?.valor && typeof data.valor === 'object' ? data.valor : null;
}

async function gravarChave(supabase, chave, valor) {
  const { error } = await supabase.from('config').upsert({ chave, valor, updated_at: new Date().toISOString() });
  if (error) throw new Error(`Falha ao salvar a configuração (${chave}).`);
}

export async function lerConfigDm(supabase) {
  return normalizarConfigDm(await lerChave(supabase, CHAVE_CONFIG_DM));
}

export async function salvarConfigDm(supabase, config) {
  await gravarChave(supabase, CHAVE_CONFIG_DM, normalizarConfigDm(config));
}

export async function lerEstadoDm(supabase) {
  const v = (await lerChave(supabase, CHAVE_ESTADO_DM)) || {};
  return {
    respondidas: v.respondidas && typeof v.respondidas === 'object' ? v.respondidas : {},
    historico: Array.isArray(v.historico) ? v.historico : [],
    ultimaExecucao: v.ultimaExecucao || null,
  };
}

/**
 * Uma passada. `simular: true` (botão "Testar agora" do painel) não envia nada nem grava estado: só
 * devolve quem receberia o aviso, olhando as últimas 24 h mesmo com a automação desligada.
 */
export async function executarDm({ env = {}, simular = false, prazoMs = 20000 } = {}) {
  const limiteEm = Date.now() + prazoMs;
  const ctx = await carregarContexto(env);
  if (!ctx.supabase) return { ok: false, motivo: 'supabase_ausente', acoes: [] };
  const config = await lerConfigDm(ctx.supabase);
  const redes = [
    { rede: 'instagram', ligada: config.instagramLigado, desde: config.instagramLigadoEm },
    { rede: 'facebook', ligada: config.facebookLigado, desde: config.facebookLigadoEm },
  ].filter((r) => simular || r.ligada);
  if (!redes.length) return { ok: true, motivo: 'desligada', acoes: [] };
  if (!ctx.token) return { ok: false, motivo: 'sem_token', acoes: [] };

  let pagina;
  try {
    pagina = escolherPagina(await listarPaginas(ctx.token), { pageId: ctx.config.fbPageId, igUserId: ctx.config.igUserId });
  } catch (err) {
    console.warn('[dm] Falha ao listar as Páginas:', err.code || err.name);
    return { ok: false, motivo: 'meta_erro', erro: explicarErroMeta(err), acoes: [] };
  }
  if (!pagina) return { ok: false, motivo: 'sem_pagina', erro: 'O token não enxerga nenhuma Página do Facebook.', acoes: [] };

  const textoPadrao = montarMensagemDm(config.mensagem);
  const textoPreco = montarMensagemDm(MENSAGEM_PRECO);
  const estado = await lerEstadoDm(ctx.supabase);
  const agora = Date.now();
  const proprios = [pagina.pageId, pagina.igUserId, ctx.config.igUserId];
  const acoes = [];
  const avisos = [];
  let enviadas = 0;

  for (const { rede, desde } of redes) {
    if (Date.now() > limiteEm) break;
    if (rede === 'instagram' && !pagina.igUserId) { avisos.push('A Página não tem um Instagram profissional ligado.'); continue; }
    let conversas;
    try {
      conversas = await listarConversas(pagina.token, pagina.pageId, rede, 20);
    } catch (err) {
      console.warn(`[dm] Falha ao ler as conversas (${rede}):`, err.code || err.name);
      avisos.push(`${rede === 'instagram' ? 'Instagram' : 'Facebook'}: ${explicarErroMeta(err)}`);
      continue;
    }
    const desdeIso = simular ? new Date(agora - DIA_MS).toISOString() : desde;
    const pendentes = selecionarConversasDm(conversas, { proprios, desdeIso, respondidas: estado.respondidas, agora });
    for (const p of pendentes) {
      if (Date.now() > limiteEm || enviadas >= MAX_POR_EXECUCAO) break;
      const acao = { rede, usuario: p.usuario || '', mensagemCliente: String(p.texto || '').slice(0, 140), em: new Date().toISOString() };
      if (simular) { acoes.push({ ...acao, resultado: 'responderia' }); continue; }
      try {
        await enviarDm(pagina.token, pagina.pageId, p.destinatarioId, reclamaDePrecoMaior(p.textoRecente) ? textoPreco : textoPadrao);
        estado.respondidas[p.conversaId] = acao.em;
        enviadas += 1;
        acoes.push({ ...acao, resultado: 'respondida' });
      } catch (err) {
        console.warn(`[dm] Falha ao responder (${rede}):`, err.code || err.name);
        acoes.push({ ...acao, resultado: 'falhou', erro: explicarErroMeta(err) });
        // Sem permissão de mensagem: as outras conversas desta rede vão falhar igual.
        if (err.code === 10 || err.code === 200 || err.code === 230 || err.code === 551) break;
      }
    }
  }

  if (!simular) {
    const historico = [...acoes, ...estado.historico].slice(0, MAX_HISTORICO);
    await gravarChave(ctx.supabase, CHAVE_ESTADO_DM, {
      respondidas: podarRespondidas(estado.respondidas, agora),
      historico,
      ultimaExecucao: { em: new Date().toISOString(), enviadas, avisos },
    });
  }
  return { ok: true, acoes, avisos, enviadas };
}
