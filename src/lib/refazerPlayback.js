// Painel: refazer o playback de um cliente que gerou com a versão errada (27/12/2026). Na página do
// cliente, playback pronto não tem volta; aqui o dono grava de outra versão ou devolve a escolha.

import { getOrder, updateOrder } from './supabaseDb.js';
import { dispararSeparacaoVps, playbackTravado } from './playbackVps.js';
import { faixasDoPedido } from './faixasDoPedido.js';

const temAcesso = (o) => Boolean(o.hasPlaybackAccess || o.playbackAddonPaid);

/**
 * acao 'gerar': grava o playback da faixa `audioUrl`. acao 'liberar': apaga o atual da página, e o
 * cliente escolhe a versão e gera de novo, sem pagar.
 * @returns {Promise<{ok: true, playbackStatus: string|null} | {ok: false, status: number, error: string}>}
 */
export async function refazerPlayback({ orderId, acao, audioUrl }, env = {}, deps = {}) {
  const ler = deps.getOrder || getOrder;
  const gravar = deps.updateOrder || updateOrder;
  const order = await ler(orderId, env);
  if (!order) return { ok: false, status: 404, error: 'Pedido não encontrado.' };
  if (!temAcesso(order)) return { ok: false, status: 409, error: 'Este pedido não tem Playback. Ligue o Playback nos pacotes e salve primeiro.' };
  // A VPS ignora um pedido repetido enquanto o anterior roda, e o antigo gravaria por cima do novo.
  if (order.playbackStatus === 'GERANDO' && !playbackTravado(order)) {
    return { ok: false, status: 409, error: 'Já tem um playback sendo gerado. Espere terminar (até 6 minutos) e tente de novo.' };
  }

  const limpo = { playbackUrl: null, playbackError: null, vocalUrl: null };
  if (acao === 'liberar') {
    await gravar(order.id, { ...limpo, playbackStatus: null, playbackChosenAudioId: null, playbackChosenAudioUrl: null }, env);
    return { ok: true, playbackStatus: null };
  }
  if (acao !== 'gerar') return { ok: false, status: 400, error: 'Ação inválida.' };
  if (!faixasDoPedido(order).some((f) => f.url === audioUrl)) return { ok: false, status: 400, error: 'Escolha uma das versões deste pedido.' };

  const arquivos = (Array.isArray(order.audioFiles) ? order.audioFiles : []).map((f) => (typeof f === 'string' ? f : f?.url));
  const antes = {
    playbackUrl: order.playbackUrl || null,
    playbackStatus: order.playbackUrl ? 'READY' : 'FAILED',
    vocalUrl: order.vocalUrl || null,
    playbackChosenAudioId: order.playbackChosenAudioId || null,
    playbackChosenAudioUrl: order.playbackChosenAudioUrl || null,
  };
  await gravar(order.id, {
    ...limpo,
    playbackStatus: 'GERANDO',
    playbackStartedAt: new Date().toISOString(),
    playbackChosenAudioId: order.audioIds?.[arquivos.indexOf(audioUrl)] || null,
    playbackChosenAudioUrl: audioUrl,
  }, env);
  const disparo = await (deps.disparar || dispararSeparacaoVps)({ orderId: order.id, audioUrl, env });
  if (!disparo.ok) {
    // Não deixa o cliente sem o playback que ele já tinha.
    await gravar(order.id, antes, env);
    return { ok: false, status: 502, error: `A VPS de áudio não aceitou (${disparo.motivo}). O playback anterior continua lá.` };
  }
  return { ok: true, playbackStatus: 'GERANDO' };
}
