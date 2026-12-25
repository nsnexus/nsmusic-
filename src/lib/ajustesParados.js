// Ajuste PAGO que não virou versão nova (22/12/2026: vários clientes pagaram e nada foi gravado, sem
// nenhum registro no painel). Dois buracos:
//   - "interrompido": aplicarAjustePago marca a cobrança como aplicada ANTES de mandar gravar (para
//     webhook e polling não gravarem duas vezes). Se a execução morria no meio (cliente fechou o chat,
//     webhook desconectou), a cobrança ficava marcada e ninguém mais olhava para ela;
//   - "refazer": a gravação nem começou ou falhou depois de começar, e o pedido voltou calado para a
//     versão antiga.
// O cron (/api/orders/reconcile, fase de pagamentos) chama recuperarAjustesParados; o que ele não
// resolve aparece no painel (componentes admin/AjustesParados).
//
// Só entra cobrança com provider 'efi_ajuste_aplicado', gravado depois de a Efí confirmar o Pix.
import { getOrder, updateOrder } from './supabaseDb.js';
import { mapSupabaseOrderToFirestore } from './supabaseSync.js';
import { SKU_AJUSTE, PROVEDOR_APLICADO, aplicarAjustePago, assinaturaAudio } from './ajustePago.js';

export const MAX_TENTATIVAS = 2;
const JANELA_MS = 48 * 60 * 60 * 1000;
const GRAVACAO_MS = 20 * 60 * 1000;
// Tempo para uma aplicação em andamento terminar antes de ser dada como interrompida.
const FOLGA_MS = 4 * 60 * 1000;
const POR_RODADA = 3;
const COLUNAS = 'id,order_number,customer_name,production_status,audio_url,audio_files,suno_task_id,suno_requested_at,extras';

const lista = (v) => (Array.isArray(v) ? v : []);
const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const mesmo = (a, b) => String(a || '').toUpperCase() === String(b || '').toUpperCase();
const chaveEstado = (txid) => `ajuste_retomada_${txid}`;

/**
 * O que aconteceu com um ajuste já pago.
 * @returns {{situacao: 'pronto'|'gravando'|'interrompido'|'registrar'|'refazer'|'humano', motivo?: string, ajuste?: object, pendente?: object}}
 */
export function diagnosticarAjuste(pedido, txid, agora = Date.now()) {
  if (pedido?.gerandoNovaVersao) return { situacao: 'gravando' };
  const aplicados = lista(pedido?.ajustesAplicados);
  const ajuste = aplicados.find((a) => mesmo(a?.txid, txid));

  if (!ajuste) {
    if (lista(pedido?.ajustePaymentIds).some((t) => mesmo(t, txid))) return { situacao: 'pronto' }; // saiu dos 30 últimos
    const pendente = objeto(pedido?.ajustesPendentes)[txid];
    if (!pendente) return { situacao: 'humano', motivo: 'O pagamento caiu, mas o pedido do ajuste não ficou salvo.' };
    // Uma música foi gravada depois deste Pix: ou é a deste ajuste (caiu só o registro) ou é de outro.
    const gravou = lista(pedido.audioHistory).some((h) => h?.taskId && h.taskId === pedido.sunoTaskId)
      && Date.parse(pedido.sunoRequestedAt || '') >= Date.parse(pendente.criadoEm || '');
    if (!gravou) return { situacao: 'interrompido', pendente };
    if (aplicados.some((a) => a?.taskId && a.taskId === pedido.sunoTaskId)) {
      return { situacao: 'humano', pendente, motivo: 'O cliente pagou mais de um ajuste e outro já foi gravado depois deste.' };
    }
    return { situacao: 'registrar', pendente };
  }

  // Mudou o áudio desde o ajuste (gravou, ou alguém resolveu pelo painel): não mexe.
  if (!ajuste.assinaturaAntes || assinaturaAudio(pedido) !== ajuste.assinaturaAntes) return { situacao: 'pronto', ajuste };
  const inicio = Date.parse(ajuste.refeitoEm || ajuste.pagoEm || '');
  if (ajuste.ok && agora - inicio < GRAVACAO_MS) return { situacao: 'gravando', ajuste };
  if (!ajuste.tipo) return { situacao: 'humano', ajuste, motivo: 'O pagamento caiu, mas o pedido do ajuste não ficou salvo.' };
  if (ajuste.tipo === 'letra' && pedido.lyricsAjustadaEm !== ajuste.pagoEm) {
    return { situacao: 'humano', ajuste, motivo: 'A letra nova deste ajuste não é a que está no pedido.' };
  }
  return { situacao: 'refazer', ajuste };
}

/** Ajustes pagos nas últimas 48 h que ainda não viraram versão nova (mais antigos primeiro). */
export async function listarAjustesParados(supabase, agora = Date.now()) {
  const { data: cobrancas, error } = await supabase.from('order_payment_intents')
    .select('order_id,txid,expected_amount,created_at')
    .eq('sku', SKU_AJUSTE)
    .eq('provider', PROVEDOR_APLICADO)
    .gte('created_at', new Date(agora - JANELA_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);

  const pedidos = new Map();
  const ids = [...new Set((cobrancas || []).map((c) => c.order_id).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 50) {
    const { data, error: erroPedidos } = await supabase.from('orders').select(COLUNAS).is('deleted_at', null).in('id', ids.slice(i, i + 50));
    if (erroPedidos) throw new Error(erroPedidos.message);
    for (const row of data || []) pedidos.set(row.id, mapSupabaseOrderToFirestore(row));
  }

  const parados = (cobrancas || []).map((c) => {
    const pedido = pedidos.get(c.order_id);
    return pedido ? { cobranca: c, pedido, ...diagnosticarAjuste(pedido, c.txid, agora) } : null;
  }).filter((p) => p && p.situacao !== 'pronto' && p.situacao !== 'gravando').reverse();

  if (parados.length) {
    const estados = new Map();
    for (let i = 0; i < parados.length; i += 50) {
      const { data, error: erroEstado } = await supabase.from('config').select('chave,valor,updated_at')
        .in('chave', parados.slice(i, i + 50).map((p) => chaveEstado(p.cobranca.txid)));
      if (erroEstado) throw new Error(erroEstado.message);
      for (const l of data || []) estados.set(l.chave, l);
    }
    for (const p of parados) {
      const e = estados.get(chaveEstado(p.cobranca.txid));
      p.estado = e ? { tentativas: Number(e.valor?.tentativas) || 0, em: Date.parse(e.updated_at) } : null;
    }
  }
  return parados;
}

/** Só UMA chamada fica com a tentativa: INSERT na chave única ou UPDATE condicionado à tentativa lida. */
async function reservarTentativa(supabase, txid, estado, tentativas) {
  const agora = new Date().toISOString();
  const linha = { valor: { tentativas }, updated_at: agora };
  if (!estado) {
    const { error } = await supabase.from('config').insert({ chave: chaveEstado(txid), ...linha });
    return !error;
  }
  const { data, error } = await supabase.from('config').update(linha)
    .eq('chave', chaveEstado(txid)).eq('valor->>tentativas', String(estado.tentativas))
    .select('chave');
  return !error && Array.isArray(data) && data.length > 0;
}

/** Grava de novo um ajuste pago. Quem chama já reservou a tentativa. */
export async function retomarAjuste(orderId, txid, valorPago, env = {}, deps = {}) {
  const regerar = deps.regerarMusica || (async (...a) => (await import('./agentTools.js')).regerarMusica(...a));
  const pedido = await getOrder(orderId, env);
  if (!pedido) return { ok: false, motivo: 'pedido_nao_encontrado' };
  const d = diagnosticarAjuste(pedido, txid); // relê: pode ter sido resolvido nesse meio-tempo

  if (d.situacao === 'interrompido' || d.situacao === 'registrar') {
    // A cobrança já está reservada e confirmada na Efí: segue o caminho normal de onde parou.
    const r = await aplicarAjustePago(pedido, txid, { transaction_amount: valorPago }, env, {
      ...deps,
      reservarExecucao: async () => true,
      ...(d.situacao === 'registrar' ? { soRegistrarTaskId: pedido.sunoTaskId } : {}),
    });
    return { ok: Boolean(r.ajuste?.ok), motivo: r.ajuste?.ok ? null : r.reason || 'falha_na_geracao' };
  }
  if (d.situacao !== 'refazer') return { ok: false, motivo: d.situacao };

  const { ajuste } = d;
  const ritmo = ajuste.tipo === 'ritmo';
  const r = await regerar(pedido, {
    novoEstilo: ritmo ? ajuste.estilo : null,
    novoClima: ritmo ? ajuste.clima || null : null,
    novaVoz: ajuste.tipo === 'voz' ? ajuste.voz || null : null,
    pago: true,
    manterBatida: ajuste.tipo === 'letra',
  }, env);
  const atual = (await getOrder(orderId, env)) || pedido;
  await updateOrder(orderId, {
    ajustesAplicados: lista(atual.ajustesAplicados).map((a) => (mesmo(a?.txid, txid)
      ? { ...a, ok: Boolean(r?.ok), motivo: r?.ok ? null : r?.motivo || 'erro', taskId: r?.taskId || a.taskId || null, refeitoEm: new Date().toISOString() }
      : a)),
  }, env);
  return { ok: Boolean(r?.ok), motivo: r?.ok ? null : r?.motivo || 'erro' };
}

export async function recuperarAjustesParados(env, supabase, { agora = Date.now(), deps = {} } = {}) {
  const resultado = { parados: 0, retomados: 0, falharam: 0, precisamDeGente: 0 };
  const parados = await listarAjustesParados(supabase, agora);
  resultado.parados = parados.length;
  let feitos = 0;
  const pedidosDaRodada = new Set();
  for (const p of parados) {
    const { estado, cobranca } = p;
    if (p.situacao === 'humano' || (estado?.tentativas || 0) >= MAX_TENTATIVAS) { resultado.precisamDeGente += 1; continue; }
    if (estado && agora - estado.em < (estado.tentativas ? GRAVACAO_MS : FOLGA_MS)) continue;
    // Interrompido visto pela primeira vez: só anota, porque pode estar sendo aplicado agora mesmo.
    if (!estado && p.situacao !== 'refazer') { await reservarTentativa(supabase, cobranca.txid, null, 0); continue; }
    // Um ajuste por pedido de cada vez: o segundo espera a gravação do primeiro.
    if (feitos >= POR_RODADA || pedidosDaRodada.has(cobranca.order_id)) continue;
    if (!(await reservarTentativa(supabase, cobranca.txid, estado, (estado?.tentativas || 0) + 1))) continue;
    feitos += 1;
    pedidosDaRodada.add(cobranca.order_id);
    try {
      const r = await retomarAjuste(cobranca.order_id, cobranca.txid, Number(cobranca.expected_amount), env, deps);
      if (r.ok) resultado.retomados += 1; else resultado.falharam += 1;
    } catch (err) {
      resultado.falharam += 1;
      console.warn('[ajustesParados] Falha ao retomar ajuste pago:', err?.message);
    }
  }
  return resultado;
}
