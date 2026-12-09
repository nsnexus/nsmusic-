import { describe, it, expect, vi } from 'vitest';
import { estaGravando, puxarResultadoDaGeracao } from '@/lib/puxarGeracao';

// 08/12/2026: ajuste pago às 13:51 já estava pronto na Kie e só entrou no pedido às 14:00,
// quando alguém consultou. Abrir o pedido passa a puxar o resultado.
describe('puxarResultadoDaGeracao', () => {
  const agora = Date.parse('2026-12-08T17:00:00.000Z');
  const pedido = (extra = {}) => ({ id: `p-${Math.random()}`, sunoTaskId: 'b4223', sunoRequestedAt: '2026-12-08T16:51:59.000Z', gerandoNovaVersao: true, ...extra });
  const ok = () => vi.fn(async () => new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200 }));

  it('consulta a rota de status da tarefa do pedido', async () => {
    const f = ok();
    const p = pedido();
    expect(await puxarResultadoDaGeracao(p, {}, { agora, fetchImpl: f })).toBe(true);
    expect(String(f.mock.calls[0][0])).toContain('/api/suno/status?taskId=b4223');
  });

  it('não consulta no primeiro minuto nem duas vezes seguidas', async () => {
    const f = ok();
    expect(await puxarResultadoDaGeracao(pedido({ sunoRequestedAt: '2026-12-08T16:59:30.000Z' }), {}, { agora, fetchImpl: f })).toBe(false);
    const p = pedido();
    await puxarResultadoDaGeracao(p, {}, { agora, fetchImpl: f });
    await puxarResultadoDaGeracao(p, {}, { agora: agora + 20000, fetchImpl: f });
    expect(f).toHaveBeenCalledTimes(1);
    await puxarResultadoDaGeracao(p, {}, { agora: agora + 60000, fetchImpl: f });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('nunca lança', async () => {
    const f = vi.fn(async () => { throw new Error('rede'); });
    expect(await puxarResultadoDaGeracao(pedido(), {}, { agora, fetchImpl: f })).toBe(false);
  });

  it('estaGravando cobre o status mascarado e o real', () => {
    expect(estaGravando({ sunoTaskId: 't', productionStatus: 'AUDIO_GERADO', gerandoNovaVersao: true })).toBe(true);
    expect(estaGravando({ sunoTaskId: 't', productionStatus: 'GERANDO_AUDIO' })).toBe(true);
    expect(estaGravando({ sunoTaskId: 't', productionStatus: 'AUDIO_GERADO' })).toBe(false);
    expect(estaGravando({ productionStatus: 'GERANDO_AUDIO' })).toBe(false);
  });
});

import { motivoDasDuasFalhas } from '@/lib/suno';

describe('motivoDasDuasFalhas (08/12/2026)', () => {
  it('guarda o motivo real dos dois provedores', () => {
    expect(motivoDasDuasFalhas('kie_429', 'salpx', { status: 402, error: 'Salpx recusou: insufficient balance' }))
      .toBe('kie_429 | salpx_402: Salpx recusou: insufficient balance');
    expect(motivoDasDuasFalhas('kie_500', 'salpx', {})).toBe('kie_500 | salpx_unknown');
  });
});

import { modeloUnifically } from '@/lib/suno';

describe('modeloUnifically', () => {
  it('troca o modelo fora da lista (chirp-hawk) por chirp-crow e mantém os válidos', () => {
    expect(modeloUnifically('chirp-hawk')).toBe('chirp-crow');
    expect(modeloUnifically('')).toBe('chirp-crow');
    expect(modeloUnifically('chirp-bluejay')).toBe('chirp-bluejay');
    expect(modeloUnifically(' CHIRP-FENIX ')).toBe('chirp-fenix');
  });
});

import { estaGerandoMusica } from '@/lib/suno';

describe('estaGerandoMusica (09/12/2026)', () => {
  it('reconhece a regeração mascarada como AUDIO_GERADO', () => {
    expect(estaGerandoMusica({ productionStatus: 'GERANDO_AUDIO' })).toBe(true);
    expect(estaGerandoMusica({ productionStatus: 'AUDIO_GERADO', gerandoNovaVersao: true })).toBe(true);
    expect(estaGerandoMusica({ productionStatus: 'AUDIO_GERADO' })).toBe(false);
  });
});
