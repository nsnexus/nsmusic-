// Ajuste pago pelo chat de suporte (/suporte): o cliente troca o ritmo ou grava a letra ajustada de
// uma música JÁ PAGA, pelo preço do catálogo.
//
// Fluxo:
//   1. criarCobrancaAjuste: o chat pede o ajuste → grava o que vai ser feito em
//      `ajustesPendentes[txid]` no pedido e cria uma cobrança Pix REAL na Efí, indexada em
//      order_payment_intents (assim o webhook da Efí acha o pedido pelo txid).
//   2. O pagamento cai → webhook da Efí OU polling de /api/payments/status → applyPaymentApproval
//      → SKU `ajuste_musica` → aplicarAjustePago (este módulo).
//   3. aplicarAjustePago confere o valor, garante que só UMA chamada executa (webhook e polling
//      correm em paralelo) e regera a música com o ajuste.
//
// Regras do projeto respeitadas aqui:
//   - valor vem do catálogo (pricing.js), nunca do cliente;
//   - nada é liberado sem a Efí confirmar (quem chama já consultou a Efí nesta requisição);
//   - o ajuste a aplicar vem do que o SERVIDOR gravou no pedido, não do corpo da requisição;
//   - paymentStatus e acessos a add-on não são tocados.

import { getPriceForSku } from './pricing.js';
import { createPixCharge, generateTxid, getChargeStatus } from './efi.js';
import { assinaturaAudio } from './assinaturaAudio.js';
import { getSupabaseEdge } from './supabase-edge.js';
import { getOrder, updateOrder } from './supabaseDb.js';
import { regerarMusica } from './agentTools.js';
import { numeroDoDono } from './ownerPhone.js';

export const SKU_AJUSTE = 'ajuste_musica';
export const TIPOS_AJUSTE = new Set(['ritmo', 'letra', 'voz']);

const VOZES = [[/due(t|tt)o|casal|(homem|masculin\w*) e (mulher|feminin\w*)|(mulher|feminin\w*) e (homem|masculin\w*)/, 'dueto'], [/feminin|mulher/, 'feminina'], [/masculin|homem/, 'masculina']];
/** 'feminina' | 'masculina' | 'dueto' | '' a partir do que foi escrito. */
export function limparVoz(texto) {
  const t = String(texto || '').toLowerCase();
  return VOZES.find(([re]) => re.test(t))?.[1] || '';
}

/** Música com a voz clonada do próprio cliente: trocar por voz de estúdio não é este ajuste. */
export function temVozClonada(p) {
  return Boolean(p?.isCustomVoice || p?.voiceType === 'minha_voz' || p?.extras?.isCustomVoice);
}
const PROVEDOR_LIVRE = 'efi';
export const PROVEDOR_APLICADO = 'efi_ajuste_aplicado';

export function pedidoPago(p) {
  return p?.paymentStatus === 'PAGAMENTO_APROVADO' || p?.paymentStatus === 'PAGO';
}

function lerObjeto(p, campo) {
  const v = p?.[campo] ?? p?.extras?.[campo];
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function lerLista(p, campo) {
  const v = p?.[campo] ?? p?.extras?.[campo];
  return Array.isArray(v) ? v : [];
}

export { assinaturaAudio };

// A barra fica: os nomes do catálogo usam ("Samba / Pagode", "Forró / Baião").
export function limparEstilo(texto) {
  return String(texto || '').replace(/[^\p{L}\p{N} ,.&'/-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

async function avisarDono(texto, env) {
  try {
    const { sendWApiTextMessage } = await import('./whatsapp.js');
    await sendWApiTextMessage(numeroDoDono(env), texto, env);
  } catch (err) {
    console.warn('[ajustePago] Falha ao avisar o dono:', err?.message);
  }
}

/**
 * WhatsApp para o CLIENTE logo que o ajuste pago começa a gravar, com o link do pedido.
 * Sem isso, quem pagava e fechava o chat ficava sem notícia e ia cobrar no WhatsApp da loja
 * ("paguei o ajuste e não chegou nada" — 08/12/2026). Roda uma vez só: quem chama já passou por
 * reservarExecucao.
 */
export function mensagemAjusteEmGravacao(pedido, link) {
  const nome = String(pedido?.customerName || '').trim().split(/\s+/)[0];
  const saudacao = nome && !/^\d/.test(nome) && nome !== 'Cliente' ? `Oi, ${nome}! ` : 'Oi! ';
  return `✅ *Pagamento do ajuste confirmado!*\n\n${saudacao}Já mandamos gravar a nova versão da sua música. 🎶\n\n`
    + `Leva uns *5 minutinhos*. Depois é só abrir o link do seu pedido para ouvir e baixar:\n${link}\n\n`
    + 'Se ela não aparecer em 10 minutos, responda esta mensagem que a gente resolve.';
}

async function avisarCliente(pedido, env) {
  const telefone = pedido?.whatsappSenderPhone || pedido?.customerPhone;
  if (!telefone) return;
  try {
    // Chips NUNCA mandam mensagem primeiro: só responde se o cliente já tiver chamado algum chip.
    const { getEvolutionConfig } = await import('./whatsapp.js');
    const { responderPeloChip } = await import('./frotaWhatsapp.js');
    const { resolveDeliveryUrl } = await import('./whatsappTemplates.js');
    const evoBase = await getEvolutionConfig(env);
    if (!evoBase?.enabled) return;
    await responderPeloChip(env, telefone, mensagemAjusteEmGravacao(pedido, resolveDeliveryUrl(pedido.id)), { evoBase });
  } catch (err) {
    console.warn('[ajustePago] Falha ao avisar o cliente do ajuste em gravação:', err?.message);
  }
}

// Ajustes pendentes criados antes desta data não são conferidos sozinhos: até a correção de
// 09/12/2026 o cron pulava todo Pix de ajuste e o dono refez vários à mão — conferir esses agora
// regravaria a música por cima do que ele já entregou.
export const AJUSTES_CONFERIDOS_DESDE = '2026-12-09T18:45:00.000Z';
// O Pix vale 24 h (PIX_VALIDADE_SEGUNDOS em efi.js); 1 h de folga para webhook atrasado.
const JANELA_AJUSTE_MS = 25 * 60 * 60 * 1000;
const MAX_AJUSTES_CONFERIDOS = 5;

const VALIDADE_LETRA_MS = 24 * 60 * 60 * 1000;

/**
 * Letra nova que o cliente pediu no chat e ainda não foi gravada. Trocar o ritmo grava a música de
 * novo, então ela tem que ir junto: em 24/12/2026 o cliente pediu "Taísa" com acento, depois mudou o
 * ritmo, pagou, e a gravação saiu com a letra antiga.
 */
export function letraPendente(pedido, agora = Date.now()) {
  const proposta = lerObjeto(pedido, 'ajusteLetraProposta');
  const letra = String(proposta.letra || '');
  if (letra.length < 40 || letra === pedido?.lyrics) return null;
  if (!(agora - Date.parse(proposta.criadoEm || '') < VALIDADE_LETRA_MS)) return null;
  return { letra, instrucao: String(proposta.instrucao || '').slice(0, 500) };
}

/** Txids de ajustes ainda pendentes que valem ser conferidos na Efí (mais novo primeiro). */
export function ajustesParaConferir(pedido, agora = Date.now()) {
  const desde = Math.max(Date.parse(AJUSTES_CONFERIDOS_DESDE), agora - JANELA_AJUSTE_MS);
  const aplicados = new Set(lerLista(pedido, 'ajustePaymentIds').map((t) => String(t).toUpperCase()));
  return Object.entries(lerObjeto(pedido, 'ajustesPendentes'))
    .filter(([txid, p]) => /^[A-Za-z0-9]{26,35}$/.test(txid) && !aplicados.has(txid.toUpperCase())
      && Date.parse(p?.criadoEm || '') >= desde)
    .sort(([, a], [, b]) => Date.parse(b.criadoEm) - Date.parse(a.criadoEm))
    .slice(0, MAX_AJUSTES_CONFERIDOS)
    .map(([txid]) => txid);
}

/**
 * Pergunta à Efí se algum Pix de ajuste pendente do pedido já foi pago e, se foi, aprova pelo
 * caminho de sempre (applyPaymentApproval → aplicarAjustePago, que só executa uma vez).
 * Usado quando o cliente diz que pagou, manda comprovante ou pede um ajuste novo — antes, se o
 * pagamento caía depois dos 6 min de espera do chat, ninguém mais conferia (09/12/2026).
 * @returns {Promise<{pagos: string[], pendentes: string[], erro: boolean}>}
 */
export async function conferirAjustesPendentes(pedido, env = {}, deps = {}) {
  const consultar = deps.getChargeStatus || getChargeStatus;
  const aprovar = deps.applyPaymentApproval || (async (...args) => (await import('./payments.js')).applyPaymentApproval(...args));
  const txids = ajustesParaConferir(pedido);
  const pagos = [];
  let erro = false;
  for (const txid of txids) {
    try {
      const cobranca = await consultar(txid, env);
      if (cobranca?.status !== 'CONCLUIDA') continue;
      const r = await aprovar(pedido.id, txid, { status: 'approved', transaction_amount: Number(cobranca.valor?.original) }, env);
      if (r?.applied || r?.reason === 'already_processed') pagos.push(txid);
    } catch (err) {
      erro = true;
      console.warn('[ajustePago] Falha ao conferir Pix de ajuste na Efí:', err?.efiStatus || err?.message);
    }
  }
  return { pagos, pendentes: txids, erro };
}

/**
 * Cria o Pix de um ajuste e grava o ajuste como pendente no pedido.
 * @param {object} pedido pedido já carregado do banco
 * @param {{tipo: 'ritmo'|'letra', estilo?: string, clima?: string}} ajuste
 * @returns {Promise<{ok: true, txid: string, pixCopiaECola: string, valor: number} | {ok: false, motivo: string}>}
 */
export async function criarCobrancaAjuste(pedido, ajuste, env = {}, { liberado = false } = {}) {
  if (!pedido?.id) return { ok: false, motivo: 'sem_pedido' };
  // `liberado`: música bônus cujo pedido principal está pago (conferido pelo servidor em
  // suporteChat.contextoDoPedido, nunca vindo do cliente).
  if (!pedidoPago(pedido) && !liberado) return { ok: false, motivo: 'pedido_nao_pago' };
  if (!TIPOS_AJUSTE.has(ajuste?.tipo)) return { ok: false, motivo: 'tipo_invalido' };

  const pendente = { tipo: ajuste.tipo, criadoEm: new Date().toISOString() };
  if (ajuste.tipo === 'ritmo') {
    const estilo = limparEstilo(ajuste.estilo);
    if (estilo.length < 3) return { ok: false, motivo: 'estilo_invalido' };
    pendente.estilo = estilo;
    // Clima novo (opcional): ausente = mantém o clima atual da música.
    const clima = limparEstilo(ajuste.clima);
    if (clima.length >= 3) pendente.clima = clima;
    const junto = letraPendente(pedido);
    if (junto) Object.assign(pendente, junto);
  } else if (ajuste.tipo === 'voz') {
    pendente.voz = limparVoz(ajuste.voz);
    if (!pendente.voz || temVozClonada(pedido)) return { ok: false, motivo: 'voz_invalida' };
    const junto = letraPendente(pedido);
    if (junto) Object.assign(pendente, junto);
  } else {
    // A letra nova é a que o SERVIDOR gerou e guardou para o cliente aprovar (propostaDeLetra).
    const proposta = lerObjeto(pedido, 'ajusteLetraProposta');
    if (!proposta.letra || String(proposta.letra).length < 40) return { ok: false, motivo: 'sem_proposta_de_letra' };
    pendente.letra = String(proposta.letra);
    pendente.instrucao = String(proposta.instrucao || '').slice(0, 500);
  }

  const valor = getPriceForSku(SKU_AJUSTE);
  pendente.valor = valor; // Congela o preço da cobrança para mudanças futuras no catálogo.
  const supabase = getSupabaseEdge(env);
  if (!supabase || !valor) return { ok: false, motivo: 'indisponivel' };

  let cobranca;
  try {
    cobranca = await createPixCharge({
      orderId: pedido.id,
      amount: valor,
      description: `Ajuste de musica NS Music ${pedido.orderNumber || pedido.id}`,
      txid: generateTxid(pedido.id),
    }, env);
  } catch (err) {
    console.warn('[ajustePago] Falha ao criar a cobrança na Efí:', err?.efiStatus || err?.message);
    return { ok: false, motivo: 'falha_na_efi' };
  }
  if (!cobranca?.pixCopiaECola || !cobranca?.txid) return { ok: false, motivo: 'falha_na_efi' };

  // Insere direto (sem reserve_order_payment): a reserva reaproveita a cobrança do mesmo SKU por
  // 55 min, e o 2º ajuste seguido receberia de volta o Pix do 1º, já pago.
  const { error: erroIntent } = await supabase.from('order_payment_intents').insert({
    order_id: pedido.id,
    sku: SKU_AJUSTE,
    expected_amount: valor,
    txid: cobranca.txid,
    qr_code: cobranca.pixCopiaECola,
    provider: PROVEDOR_LIVRE,
  });
  if (erroIntent) {
    console.warn('[ajustePago] Falha ao registrar a cobrança:', erroIntent.message);
    return { ok: false, motivo: 'falha_ao_registrar' };
  }
  const registrado = await supabase.rpc('record_order_payment_intent', {
    p_order_id: pedido.id, p_txid: cobranca.txid, p_sku: SKU_AJUSTE, p_amount: valor,
  });
  if (registrado.error || !registrado.data) return { ok: false, motivo: 'falha_ao_registrar' };

  // Relê para não apagar outro ajuste pendente gravado entre a leitura do chat e agora.
  const atual = (await getOrder(pedido.id, env)) || pedido;
  await updateOrder(pedido.id, {
    ajustesPendentes: { ...lerObjeto(atual, 'ajustesPendentes'), [cobranca.txid]: pendente },
  }, env);

  return { ok: true, txid: cobranca.txid, pixCopiaECola: cobranca.pixCopiaECola, valor };
}

/**
 * Só UMA chamada aplica cada ajuste: troca o provider da cobrança de 'efi' para
 * 'efi_ajuste_aplicado' com filtro no próprio UPDATE. O Postgres faz isso de forma atômica — quem
 * receber a linha de volta ganhou; webhook e polling simultâneos não regeram duas vezes.
 */
async function reservarExecucao(txid, env) {
  const supabase = getSupabaseEdge(env);
  if (!supabase) return false;
  const { data, error } = await supabase
    .from('order_payment_intents')
    .eq('txid', txid)
    .eq('provider', PROVEDOR_LIVRE)
    .update({ provider: PROVEDOR_APLICADO })
    .select('txid');
  if (error) {
    console.warn('[ajustePago] Falha ao reservar a execução do ajuste:', error.message);
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

/**
 * Chamado por applyPaymentApproval para o SKU `ajuste_musica`, DEPOIS de a Efí confirmar a cobrança.
 * @returns {Promise<{applied: boolean, reason?: string, sku: string, ajuste?: object}>}
 */
export async function aplicarAjustePago(orderData, txid, payment, env = {}, deps = {}) {
  const regerar = deps.regerarMusica || regerarMusica;
  const reservar = deps.reservarExecucao || reservarExecucao;
  const avisar = deps.avisarDono || avisarDono;
  const avisarOCliente = deps.avisarCliente || avisarCliente;
  const base = { sku: SKU_AJUSTE };

  if (!orderData?.id || !txid) return { ...base, applied: false, reason: 'missing_arguments' };

  const jaAplicados = lerLista(orderData, 'ajustePaymentIds').map((t) => String(t).toUpperCase());
  if (jaAplicados.includes(String(txid).toUpperCase())) return { ...base, applied: false, reason: 'already_processed' };

  const pendentes = lerObjeto(orderData, 'ajustesPendentes');
  const pendente = pendentes[txid] || null;
  // O Pix já emitido mantém seu preço. O mapa do servidor é registrado junto com a cobrança.
  // Pendentes anteriores a esta versão sem valor gravado eram cobrados a R$ 1,00.
  const registrado = Number(lerObjeto(orderData, 'paymentIntentAmountByTxid')[txid] ?? pendente?.valor);
  const preco = Number.isFinite(registrado) && registrado > 0 ? registrado : pendente ? 1 : getPriceForSku(SKU_AJUSTE);
  const valorPago = Number(payment?.transaction_amount);
  if (!Number.isFinite(valorPago) || Math.round(valorPago * 100) !== Math.round(preco * 100)) {
    console.warn(`[ajustePago] Valor pago divergente do preço da cobrança no pedido ${orderData.id}.`);
    return { ...base, applied: false, reason: 'valor_divergente' };
  }

  if (!(await reservar(txid, env))) return { ...base, applied: false, reason: 'already_processed' };
  const agora = new Date().toISOString();

  let resultado = { ok: false, motivo: 'sem_ajuste_pendente' };
  if (deps.soRegistrarTaskId) {
    // A gravação já saiu e só o registro se perdeu (ajustesParados.js): não grava de novo.
    resultado = { ok: true, taskId: deps.soRegistrarTaskId };
  } else if (pendente) {
    try {
      let pedido = orderData;
      if (pendente.letra) { // também vem no ajuste de ritmo, quando o cliente pediu os dois
        await updateOrder(orderData.id, { lyrics: pendente.letra, lyricsAjustadaEm: agora, ajusteLetraProposta: null }, env);
        pedido = { ...orderData, lyrics: pendente.letra };
      }
      resultado = await regerar(pedido, {
        novoEstilo: pendente.tipo === 'ritmo' ? pendente.estilo : null,
        novoClima: pendente.tipo === 'ritmo' ? pendente.clima || null : null,
        ...(pendente.tipo === 'voz' ? { novaVoz: pendente.voz } : {}),
        pago: true,
        // Letra nova: regrava em cima da música atual para manter a batida (Kie Upload and Cover).
        manterBatida: pendente.tipo === 'letra',
      }, env);
    } catch (err) {
      console.warn('[ajustePago] Falha ao aplicar o ajuste:', err?.message);
      resultado = { ok: false, motivo: 'erro' };
    }
  }

  const { [txid]: _aplicado, ...restantes } = pendentes;
  const aplicados = lerLista(orderData, 'ajustesAplicados');
  await updateOrder(orderData.id, {
    ajustesPendentes: restantes,
    ajustePaymentIds: [...lerLista(orderData, 'ajustePaymentIds'), String(txid)],
    ajustesAplicados: [...aplicados, {
      txid: String(txid),
      tipo: pendente?.tipo || null,
      estilo: pendente?.estilo || null,
      clima: pendente?.clima || null,
      voz: pendente?.voz || null,
      // O que o cliente escreveu ao pedir a letra nova (app de atendimento, botão ⓘ — 06/12/2026).
      instrucao: pendente?.instrucao ? String(pendente.instrucao).slice(0, 500) : null,
      valor: valorPago,
      pagoEm: agora,
      ok: Boolean(resultado.ok),
      motivo: resultado.ok ? null : resultado.motivo || null,
      taskId: resultado.taskId || null,
      assinaturaAntes: assinaturaAudio(orderData),
    }].slice(-30),
    ajustesValorPago: Math.round(((Number(orderData.ajustesValorPago ?? orderData.extras?.ajustesValorPago) || 0) + valorPago) * 100) / 100,
  }, env).catch((err) => console.warn('[ajustePago] Falha ao registrar o ajuste no pedido:', err?.message));

  if (resultado.ok) {
    await avisarOCliente(orderData, env);
  } else {
    await avisar(
      `⚠️ *Ajuste pago não aplicado*\n\nPedido: ${orderData.orderNumber || orderData.id}\n`
      + `Cliente: ${orderData.customerName || '—'}\nAjuste: ${pendente?.tipo || 'não encontrado'}\n`
      + `Motivo: ${resultado.motivo || 'erro'}\n\nO cliente pagou R$ ${valorPago.toFixed(2)} pelo chat de suporte. Precisa refazer à mão.`,
      env
    );
  }

  return { ...base, applied: true, ajuste: { ok: Boolean(resultado.ok), tipo: pendente?.tipo || null } };
}
