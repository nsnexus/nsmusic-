// App de atendimento (/admin/atendimento): o dono acha o pedido do cliente pelo celular em segundos
// (número do pedido, telefone ou nome), vê o status e manda as músicas.
//
// Funções puras: a rota /api/admin/atendimento/buscar e os testes usam. Nada aqui fala com o banco.

import { termoDeBusca } from './numeroDoPedido.js';
import { explicarFalhaGeracao } from './motivoFalhaGeracao.js';
import { isBonusOrder } from './trafficSource.js';
import { assinaturaAudio } from './assinaturaAudio.js';
import { normalizeBrazilPhoneDigits, formatarTelefoneBr } from './telefoneBr.js';

export const LIMITE_RESULTADOS = 20;
const STATUS_PAGO = new Set(['PAGAMENTO_APROVADO', 'PAGO']);
const STATUS_GERANDO = new Set(['GERANDO_AUDIO', 'EM_PRODUCAO', 'PROCESSANDO', 'GERANDO']);

// Colunas leves: a busca devolve até 20 pedidos de uma vez, sem história, fotos nem o `extras` inteiro.
export const COLUNAS_BUSCA = [
  'id', 'order_number', 'customer_name', 'customer_phone', 'honoree_name', 'occasion', 'music_style',
  'production_status', 'suno_error', 'audio_url', 'audio_files', 'payment_status', 'paid_at',
  'has_video_access', 'video_url', 'video_status', 'created_at', 'lyrics',
  'parent_order_id:extras->>parentOrderId', 'order_ref:extras->>orderRef',
  'is_second:extras->isSecondGeneration', 'origem:extras->>origem', 'paid_sku:extras->>paidSku',
  'paid_amount:extras->paidAmount', 'ajustes:extras->ajustesAplicados',
  // Provas de entrega (pedido de devolução / MED): quando ouviu, abriu a entrega, recebeu os avisos.
  'preview_listened_at', 'delivery_viewed_at:extras->>deliveryViewedAt',
  'aviso_pagamento_em:extras->>paymentWhatsappSentAt', 'aviso_musica_em:extras->>whatsappSentAt',
  // Quem pediu cada versão (bot por ajuste pago × dono pelo painel × cliente no site).
  'suno_task_id', 'suno_requested_at', 'suno_provider', 'painel:extras->geracoesPeloPainel',
].join(',');

/**
 * Descobre o que foi digitado. Uma busca só pelo campo certo é bem mais rápida que procurar o texto
 * em todas as colunas (era o que deixava a busca do painel lenta).
 * @returns {{ tipo: 'recentes'|'pedido'|'telefone'|'final'|'nome'|'curto', valor?: string, id?: string }}
 */
export function classificarBusca(texto) {
  // Mensagem inteira colada ("Olá! Vim do chat… Pedido NS-…"): busca só pelo número do pedido.
  const q = termoDeBusca(texto).slice(0, 80);
  if (!q) return { tipo: 'recentes' };
  // ID do Pix (fim a fim), o que vem no comprovante e no pedido de devolução (MED) da Efí.
  const e2e = q.replace(/\s+/g, '');
  if (/^[Ee]\d{20}[A-Za-z0-9]{11}$/.test(e2e)) return { tipo: 'pix', valor: `E${e2e.slice(1)}` };
  const digitos = q.replace(/\D/g, '');
  const soNumero = /^[\d\s()+.-]+$/.test(q);

  // "NS-MX3TJA1U-9554-2026", "mx3tja1u" ou o id interno do pedido: letras e números sem espaço.
  if (/^ns-/i.test(q) || (!soNumero && /[a-z]/i.test(q) && /\d/.test(q) && !/\s/.test(q))) {
    const limpo = q.replace(/[^A-Za-z0-9_-]/g, '');
    if (limpo.length < 4) return { tipo: 'curto' };
    return { tipo: 'pedido', valor: limpo.toUpperCase(), ...(limpo.length >= 15 ? { id: limpo } : {}) };
  }
  if (soNumero && digitos.length >= 8) {
    // Os 8 últimos dígitos acham o número com ou sem o 9 e com ou sem o 55 na frente.
    return { tipo: 'telefone', valor: normalizeBrazilPhoneDigits(digitos).slice(-8) };
  }
  // 4 a 7 dígitos: o final do número do pedido (…-9554-2026) ou o final do telefone.
  if (soNumero && digitos.length >= 4) return { tipo: 'final', valor: digitos };
  if (soNumero) return { tipo: 'curto' };

  const nome = q.replace(/[^\p{L}\p{N} '.-]/gu, '').replace(/\s+/g, ' ').trim();
  if (nome.length < 2) return { tipo: 'curto' };
  return { tipo: 'nome', valor: nome };
}

/** Filtro `or=(...)` do PostgREST para a busca. Vazio quando não há filtro (recentes/curto). */
export function filtroDaBusca(busca) {
  const v = busca?.valor || '';
  switch (busca?.tipo) {
    case 'pedido':
      return [`order_number.ilike.*${v}*`, ...(busca.id ? [`id.eq.${busca.id}`] : [])].join(',');
    case 'telefone': {
      // Gravado como "(16) 98805-7199" (formatado) ou só dígitos: cobre os dois jeitos.
      const comHifen = `${v.slice(0, 4)}-${v.slice(4)}`;
      return [`customer_phone_digits.like.*${v}`, `customer_phone.like.*${comHifen}`, `customer_phone.like.*${v}`].join(',');
    }
    case 'final':
      return [`order_number.ilike.*${v}*`, `customer_phone_digits.like.*${v}`, `customer_phone.like.*${v}`].join(',');
    case 'nome':
      return [`customer_name.ilike.*${v}*`, `honoree_name.ilike.*${v}*`].join(',');
    default:
      return '';
  }
}

/**
 * O ID do Pix (E2E) carrega a hora do pagamento: E + ISPB (8) + AAAAMMDDHHMM em UTC + 11 caracteres.
 * Serve de plano B quando a Efí não responde ou não liga o Pix a um pedido: a busca mostra os pedidos
 * pagos naquele intervalo e o atendente confere pelo nome do pagador (vem no pedido de devolução).
 * A aprovação pode chegar alguns minutos depois do Pix (consulta periódica), por isso a janela é
 * maior para frente.
 * @returns {{ de: string, ate: string, horario: string } | null}
 */
export function janelaDoE2e(e2e, antesMin = 5, depoisMin = 40) {
  const m = String(e2e || '').match(/^E\d{8}(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/);
  if (!m) return null;
  const [, ano, mes, dia, hora, min] = m.map(Number);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || hora > 23 || min > 59) return null;
  const t = Date.UTC(ano, mes - 1, dia, hora, min);
  if (!Number.isFinite(t)) return null;
  return {
    de: new Date(t - antesMin * 60000).toISOString(),
    ate: new Date(t + depoisMin * 60000).toISOString(),
    horario: new Date(t).toISOString(),
  };
}

/** Linha do banco (colunas de COLUNAS_BUSCA) → o formato de pedido que o resto do código entende. */
export function pedidoDaLinha(row) {
  if (!row?.id) return null;
  const paidAmount = Number(row.paid_amount);
  return {
    id: row.id,
    orderNumber: row.order_number || '',
    customerName: row.customer_name || '',
    customerPhone: row.customer_phone || '',
    honoreeName: row.honoree_name || '',
    occasion: row.occasion || '',
    musicStyle: row.music_style || '',
    productionStatus: row.production_status || '',
    sunoError: row.suno_error || null,
    audioUrl: row.audio_url || null,
    audioFiles: Array.isArray(row.audio_files) ? row.audio_files : [],
    paymentStatus: row.payment_status || '',
    paidAt: row.paid_at || null,
    hasVideoAccess: Boolean(row.has_video_access),
    videoUrl: row.video_url || null,
    videoStatus: row.video_status || null,
    createdAt: row.created_at || null,
    lyrics: row.lyrics || '',
    parentOrderId: row.parent_order_id || null,
    orderRef: row.order_ref || null,
    isSecondGeneration: row.is_second === true || row.is_second === 'true',
    origem: row.origem || null,
    paidSku: row.paid_sku || null,
    paidAmount: Number.isFinite(paidAmount) ? paidAmount : null,
    ajustesAplicados: Array.isArray(row.ajustes) ? row.ajustes : [],
    previewListenedAt: row.preview_listened_at || null,
    deliveryViewedAt: row.delivery_viewed_at || null,
    avisoPagamentoEm: row.aviso_pagamento_em || null,
    avisoMusicaEm: row.aviso_musica_em || null,
    sunoTaskId: row.suno_task_id || null,
    sunoRequestedAt: row.suno_requested_at || null,
    sunoProvider: row.suno_provider || null,
    geracoesPeloPainel: Array.isArray(row.painel) ? row.painel : [],
  };
}

/**
 * Quem pediu as versões: o bot (ajuste pago no chat) ou o dono (painel). A atual vem primeiro.
 * @returns {{ atual: {por:string, tipo:string, em:string|null, gerando:boolean, provedor:string|null}, pedidos: Array }}
 */
export function historicoDeVersoes(p) {
  const bot = (p.ajustesAplicados || []).filter(Boolean).map((a) => ({
    por: 'bot', tipo: a.tipo || 'ajuste', em: a.pagoEm || null, taskId: a.taskId || null, ok: a.ok !== false, motivo: a.motivo || null,
    // O que o cliente pediu (botão ⓘ do app). `instrucao` só existe nos ajustes de letra pagos a
    // partir de 06/12/2026; nos anteriores o app procura na conversa do chat (rota .../ajuste).
    txid: a.txid || null, estilo: a.estilo || null, clima: a.clima || null, instrucao: a.instrucao || null,
  }));
  const painel = (p.geracoesPeloPainel || []).filter(Boolean).map((g) => ({ por: 'painel', tipo: 'nova versão', em: g.em || null, taskId: g.taskId || null, ok: true }));
  const pedidos = [...bot, ...painel].sort((a, b) => String(b.em || '').localeCompare(String(a.em || ''))).slice(0, 6);
  const daAtual = pedidos.find((x) => x.taskId && x.taskId === p.sunoTaskId);
  const gerando = /GERANDO/.test(String(p.productionStatus || '').toUpperCase());
  return {
    atual: {
      por: daAtual?.por || 'cliente',
      tipo: daAtual?.tipo || 'criação no site',
      em: daAtual?.em || p.sunoRequestedAt || null,
      gerando,
      provedor: p.sunoProvider || null,
    },
    pedidos,
  };
}

export function totalDeFaixas(p) {
  const faixas = Array.isArray(p?.audioFiles) ? p.audioFiles.filter(Boolean).length : 0;
  return faixas || (p?.audioUrl ? 1 : 0);
}

function base(nome) {
  return String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40) || 'NS-Music';
}

/** As faixas de um pedido, apontando para o proxy de áudio (?orderId=&faixa=). */
export function faixasDoPedido(p, { bonus = false } = {}) {
  const total = totalDeFaixas(p);
  const nome = base(p?.honoreeName);
  const versao = assinaturaAudio(p);
  return Array.from({ length: total }, (_, i) => ({
    orderId: p.id,
    faixa: i,
    versao,
    rotulo: `${bonus ? 'Bônus' : 'Versão'} ${i + 1}`,
    nomeArquivo: `Musica-${nome}-${bonus ? 'bonus' : 'versao'}-${i + 1}.mp3`,
  }));
}

/** Número para o wa.me (55 + DDD + número) ou '' quando o telefone não é um celular válido. */
export function whatsappDoCliente(telefone) {
  const d = normalizeBrazilPhoneDigits(telefone);
  return d.length === 10 || d.length === 11 ? `55${d}` : '';
}

export function statusDaMusica(p, faixas) {
  if (faixas > 0) return { codigo: 'pronta', texto: 'Música pronta' };
  if (STATUS_GERANDO.has(String(p?.productionStatus || ''))) return { codigo: 'gerando', texto: 'Gerando música…' };
  if (p?.sunoError) return { codigo: 'falha', texto: 'Falha na geração' };
  return { codigo: 'sem_musica', texto: 'Sem música' };
}

/** Pago, ou bônus cujo principal está pago (mesma regra da entrega). */
export function pedidoPagoNoGrupo(p, pai = null) {
  if (STATUS_PAGO.has(String(p?.paymentStatus || ''))) return true;
  return Boolean(pai && isBonusOrder(p) && STATUS_PAGO.has(String(pai.paymentStatus || '')));
}

/**
 * Cartão do pedido para o app. `bonus` = pedidos bônus ligados a ele; `ajuste` = resultado de
 * ajusteAindaGravando (calculado pela rota) ou null.
 */
export function resumirPedido(p, { bonus = [], ajuste = null, pai = null } = {}) {
  const faixas = faixasDoPedido(p);
  const faixasBonus = bonus.flatMap((b) => faixasDoPedido(b, { bonus: true }));
  const ultimoAjuste = (p.ajustesAplicados || []).slice().reverse().find((a) => a && a.pagoEm) || null;
  return {
    id: p.id,
    numero: p.orderNumber || String(p.id).slice(0, 8),
    cliente: p.customerName && p.customerName !== 'Cliente' ? p.customerName : '',
    homenageado: p.honoreeName,
    ocasiao: p.occasion,
    estilo: p.musicStyle,
    telefone: formatarTelefoneBr(p.customerPhone) || '',
    whatsapp: whatsappDoCliente(p.customerPhone),
    criadoEm: p.createdAt,
    pago: pedidoPagoNoGrupo(p, pai),
    valorPago: p.paidAmount,
    ehBonus: isBonusOrder(p),
    status: statusDaMusica(p, faixas.length),
    motivoFalha: p?.sunoError ? explicarFalhaGeracao(p.sunoError) : '',
    faixas,
    bonus: faixasBonus,
    video: { acesso: Boolean(p.hasVideoAccess || p.videoUrl), url: p.videoUrl || '', status: p.videoStatus || '' },
    ajuste: ultimoAjuste
      ? {
        tipo: ultimoAjuste.tipo || '',
        pagoEm: ultimoAjuste.pagoEm,
        ok: Boolean(ultimoAjuste.ok),
        gravando: Boolean(ajuste),
        atrasado: Boolean(ajuste?.atrasado),
      }
      : null,
    letra: p.lyrics || '',
    versoes: historicoDeVersoes(p),
    entrega: {
      pagoEm: p.paidAt || null,
      ouviuPreviaEm: p.previewListenedAt || null,
      abriuEntregaEm: p.deliveryViewedAt || null,
      avisoPagamentoEm: p.avisoPagamentoEm || null,
      avisoMusicaEm: p.avisoMusicaEm || null,
    },
  };
}

/**
 * Junta os bônus aos principais. Bônus cujo principal não veio na busca aparece sozinho.
 * Devolve os grupos na ordem da busca (mais novos primeiro).
 */
export function agruparResultados(pedidos, filhosExtras = []) {
  const principais = (pedidos || []).filter((p) => p && !isBonusOrder(p));
  const porRef = new Map();
  for (const p of principais) {
    porRef.set(p.id, p);
    if (p.orderNumber) porRef.set(p.orderNumber, p);
  }
  const bonusDe = new Map();
  const vistos = new Set();
  const soltos = [];
  for (const b of [...(pedidos || []), ...filhosExtras]) {
    if (!b || !isBonusOrder(b) || vistos.has(b.id)) continue;
    vistos.add(b.id);
    const pai = porRef.get(b.parentOrderId) || porRef.get(b.orderRef);
    if (pai) bonusDe.set(pai.id, [...(bonusDe.get(pai.id) || []), b]);
    else if ((pedidos || []).includes(b)) soltos.push(b);
  }
  const ordem = (pedidos || []).filter((p) => p && (!isBonusOrder(p) || soltos.includes(p)));
  return ordem.map((p) => ({ principal: p, bonus: bonusDe.get(p.id) || [] }));
}

/**
 * Para ajustes antigos (sem `instrucao` gravada): as mensagens que o cliente escreveu no chat de
 * suporte nas horas antes de pagar o ajuste. `conversas` = linhas de suporte_conversas.
 * @returns {Array<{ texto: string, em: string }>}
 */
export function pedidoDoClienteNaConversa(conversas, pagoEm, { horasAntes = 6, max = 8 } = {}) {
  const fim = Date.parse(pagoEm || '');
  if (!Number.isFinite(fim)) return [];
  const inicio = fim - horasAntes * 3600000;
  return (Array.isArray(conversas) ? conversas : [])
    .flatMap((c) => (Array.isArray(c?.mensagens) ? c.mensagens : []))
    .filter((m) => m?.de === 'eu' && m.tipo === 'texto' && typeof m.texto === 'string' && m.texto.trim())
    .map((m) => ({ texto: m.texto.trim().slice(0, 600), em: String(m.em || ''), t: Date.parse(m.em || '') }))
    .filter((m) => Number.isFinite(m.t) && m.t >= inicio && m.t <= fim + 60000)
    .sort((a, b) => a.t - b.t)
    .slice(-max)
    .map(({ texto, em }) => ({ texto, em }));
}

/**
 * Todos os pedidos do mesmo telefone, separados em pagos e não pagos (pedido do dono 19/12/2026:
 * duas vezes no mesmo dia o cliente mandou o comprovante citando um pedido NÃO pago, e era de outra
 * música — o dono liberou achando que tinha sido erro). Só pedidos principais (o bônus vai junto do
 * pai). Função pura, para a rota e o teste.
 * @param {object[]} pedidos  pedidos já convertidos por pedidoDaLinha
 * @param {string} idBuscado  o pedido que o dono procurou
 */
export function pedidosDoNumero(pedidos, idBuscado = '') {
  const vistos = new Set();
  const lista = (pedidos || [])
    .filter((p) => p?.id && !p.parentOrderId && !vistos.has(p.id) && vistos.add(p.id))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .map((p) => ({
      id: p.id,
      numero: p.orderNumber || String(p.id).slice(0, 8),
      homenageado: p.honoreeName || '',
      criadoEm: p.createdAt || '',
      pagoEm: p.paidAt || '',
      pago: STATUS_PAGO.has(String(p.paymentStatus || '').toUpperCase()),
      temMusica: Boolean(p.audioUrl || (p.audioFiles || []).length),
      buscado: p.id === idBuscado,
    }));
  const buscado = lista.find((p) => p.buscado) || null;
  const pagos = lista.filter((p) => p.pago);
  return {
    total: lista.length,
    pagos,
    naoPagos: lista.filter((p) => !p.pago),
    // O alerta que faltou: o pedido citado não está pago, mas o mesmo número tem pedido pago.
    alerta: Boolean(buscado && !buscado.pago && pagos.length > 0),
  };
}

/** Últimos 8 dígitos do telefone: casa o número com e sem o 9 e com ou sem o 55. */
export function finalDoTelefone(telefone) {
  const d = String(telefone || '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-8) : '';
}
