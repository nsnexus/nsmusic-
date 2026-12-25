// Pedido com a música GRAVADA, mas sem áudio nele: a página do cliente fica em "Preparando os
// arquivos" para sempre. Aqui a gravação que já existe volta para o pedido. Não grava nada novo e não
// custa nada. Roda no reconcile (~15 min) e quando alguém abre a página do pedido.
import { mapSupabaseOrderToFirestore } from './supabaseSync.js';
import { extractAudioTracks } from './audioTracks.js';

const JANELA_MS = 7 * 24 * 60 * 60 * 1000;
const POR_RODADA = 10;

const temAudio = (o) => Boolean(o?.audioUrl || (Array.isArray(o?.audioFiles) && o.audioFiles.some(Boolean)));

/** Sinal barato, só com o pedido na mão: sem áudio, mas já houve gravação há mais de 3 min. */
export const podeTerMusicaPerdida = (o, agora = Date.now()) => Boolean(o?.id && !o.deletedAt && !temAudio(o)
  && (o.sunoTaskId || o.audioHistory?.length)
  && agora - (Date.parse(o.sunoRequestedAt || o.createdAt || '') || 0) > 3 * 60 * 1000);

/** @returns {Promise<boolean>} true quando havia gravação pronta e ela foi aplicada ao pedido. */
export async function recuperarMusica(pedido, env, supabase, { aplicar } = {}) {
  if (!pedido?.id || pedido.deletedAt || temAudio(pedido)) return false;
  const { data, error } = await supabase.from('suno_tasks')
    .select('id,status,result,created_at').eq('order_id', pedido.id).eq('status', 'COMPLETED')
    .order('created_at', { ascending: false }).limit(10);
  if (error) throw new Error(error.message);
  const prontas = (data || []).filter((t) => t?.result && extractAudioTracks(t.result).length > 0);
  // A gravação que o pedido espera; sem ela, a mais nova que ficou pronta.
  const escolhida = prontas.find((t) => t.id === pedido.sunoTaskId) || prontas[0];
  if (!escolhida) return false;
  const gravar = aplicar || (await import('./db.js')).updateTaskResult;
  // Como a música se perdeu, para achar a causa se voltar a acontecer (sem dado do cliente).
  const motivo = (pedido.tarefasSubstituidas || []).includes(escolhida.id) ? 'substituida'
    : (pedido.audioHistory || []).some((h) => h?.taskId === escolhida.id) ? 'so_no_historico' : 'so_na_tarefa';
  await gravar(escolhida.id, escolhida.result, pedido.id, env);
  // updateTaskResult engole erro de banco: confere antes de dizer que deu certo.
  const { getOrder, updateOrder } = await import('./supabaseDb.js');
  if (!temAudio(await getOrder(pedido.id, env))) return false;
  console.warn(`[recuperarMusica] Pedido ${pedido.id} recuperado (${motivo}).`);
  await updateOrder(pedido.id, { musicaRecuperada: { motivo, em: new Date().toISOString() } }, env).catch(() => {});
  return true;
}

const ultimaPorPedido = new Map();

/** Na abertura da página: em segundo plano, no máximo 1 vez por minuto por pedido. Nunca lança. */
export async function recuperarAoAbrir(pedido, env, supabase, deps = {}) {
  try {
    if (!supabase || Date.now() - (ultimaPorPedido.get(pedido.id) || 0) < 60 * 1000) return false;
    ultimaPorPedido.set(pedido.id, Date.now());
    if (ultimaPorPedido.size > 500) ultimaPorPedido.delete(ultimaPorPedido.keys().next().value);
    return await recuperarMusica(pedido, env, supabase, deps);
  } catch (e) {
    console.warn('[recuperarMusica] Falha ao abrir o pedido:', e?.message);
    return false;
  }
}

export async function recuperarPagosSemAudio(env, supabase, deps = {}) {
  const r = { verificados: 0, recuperados: 0, falharam: 0 };
  const { data, error } = await supabase.from('orders').select('*')
    .is('deleted_at', null)
    .in('payment_status', ['PAGO', 'PAGAMENTO_APROVADO'])
    .gte('paid_at', new Date(Date.now() - JANELA_MS).toISOString())
    .is('audio_url', null)
    .order('paid_at', { ascending: false })
    .limit(40);
  if (error) throw new Error(error.message);
  for (const pedido of (data || []).map(mapSupabaseOrderToFirestore)) {
    if (r.recuperados >= POR_RODADA) break;
    r.verificados += 1;
    try {
      // eslint-disable-next-line no-await-in-loop
      if (await recuperarMusica(pedido, env, supabase, deps)) r.recuperados += 1;
    } catch (e) {
      r.falharam += 1;
      console.warn('[recuperarMusica] Falha num pedido:', e?.message);
    }
  }
  return r;
}
