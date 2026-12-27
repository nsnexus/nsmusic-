import { describe, it, expect, vi } from 'vitest';
import { refazerPlayback } from '@/lib/refazerPlayback.js';
import { faixasDoPedido } from '@/lib/faixasDoPedido.js';

const u = (n) => `https://cdn/${n}.mp3`;
const pedido = {
  id: 'o', hasPlaybackAccess: true, playbackStatus: 'READY', playbackUrl: u('pb-errado'), playbackChosenAudioUrl: u('a1'),
  audioUrl: u('b1'), audioFiles: [u('b1'), u('b2')], audioIds: ['idb1', 'idb2'],
  audioHistory: [
    { id: 't1', taskId: 't1', version: 1, createdAt: '2026-12-21T10:00:00Z', audioFiles: [u('a1'), u('a2')] },
    { id: 't2', taskId: 't2', version: 2, createdAt: '2026-12-23T10:00:00Z', audioFiles: [u('b1'), u('b2')] },
  ],
};
const rodar = async (dados, p = pedido, disparo = { ok: true }) => {
  const updateOrder = vi.fn(async () => {});
  const disparar = vi.fn(async () => disparo);
  return { r: await refazerPlayback({ orderId: 'o', ...dados }, {}, { getOrder: async () => p, updateOrder, disparar }), updateOrder, disparar };
};

describe('refazer o playback pelo painel', () => {
  it('lista as faixas de todas as versões', () => {
    expect(faixasDoPedido(pedido).map((f) => f.url)).toEqual([u('b1'), u('b2'), u('a1'), u('a2')]);
  });

  it('gera com a versão escolhida, no lugar do errado', async () => {
    const { r, updateOrder, disparar } = await rodar({ acao: 'gerar', audioUrl: u('b2') });
    expect(r).toEqual({ ok: true, playbackStatus: 'GERANDO' });
    expect(updateOrder.mock.calls[0][1]).toMatchObject({ playbackUrl: null, playbackStatus: 'GERANDO', playbackChosenAudioId: 'idb2', playbackChosenAudioUrl: u('b2') });
    expect(disparar).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'o', audioUrl: u('b2') }));
  });

  it('VPS recusou: o playback anterior volta', async () => {
    const { r, updateOrder } = await rodar({ acao: 'gerar', audioUrl: u('b1') }, pedido, { ok: false, motivo: 'timeout' });
    expect(r.ok).toBe(false);
    expect(updateOrder.mock.calls.at(-1)[1]).toMatchObject({ playbackUrl: u('pb-errado'), playbackStatus: 'READY' });
  });

  it('liberar: limpa e o cliente escolhe de novo', async () => {
    const { r, updateOrder, disparar } = await rodar({ acao: 'liberar' });
    expect(r).toEqual({ ok: true, playbackStatus: null });
    expect(updateOrder.mock.calls[0][1]).toMatchObject({ playbackUrl: null, playbackStatus: null, playbackChosenAudioUrl: null });
    expect(disparar).not.toHaveBeenCalled();
  });

  it('não mexe sem acesso, com um rodando ou com áudio de fora', async () => {
    const rodando = { ...pedido, playbackStatus: 'GERANDO', playbackStartedAt: new Date().toISOString() };
    for (const [dados, p] of [
      [{ acao: 'gerar', audioUrl: u('b1') }, { ...pedido, hasPlaybackAccess: false }],
      [{ acao: 'liberar' }, rodando],
      [{ acao: 'gerar', audioUrl: 'https://outro/x.mp3' }, pedido],
    ]) {
      const { r, updateOrder } = await rodar(dados, p);
      expect(r.ok).toBe(false);
      expect(updateOrder).not.toHaveBeenCalled();
    }
  });
});
