import { describe, it, expect, vi } from 'vitest';
import { gravacaoFalhou, gravarDeNovo } from '@/lib/gravacaoFalhou.js';

const falho = { id: 'o', paymentStatus: 'PAGO', lyrics: 'letra', sunoError: 'kie_429', productionStatus: 'LETRA_GERADA' };
const rodar = async (p, regerou = { ok: true }) => {
  const regerarMusica = vi.fn(async () => regerou);
  const updateOrder = vi.fn(async () => {});
  return { r: await gravarDeNovo('o', {}, { getOrder: async () => p, updateOrder, regerarMusica }), regerarMusica, updateOrder };
};

describe('gravação que falhou', () => {
  it('só vale para quem ficou sem música', () => {
    expect(gravacaoFalhou(falho)).toBe(true);
    expect(gravacaoFalhou({ ...falho, audioUrl: 'https://cdn/1.mp3' })).toBe(false);
    expect(gravacaoFalhou({ ...falho, productionStatus: 'GERANDO_AUDIO' })).toBe(false);
    expect(gravacaoFalhou({ ...falho, sunoError: null })).toBe(false);
  });

  it('grava de novo sem gastar a cota do cliente', async () => {
    const { r, regerarMusica, updateOrder } = await rodar(falho);
    expect(r.ok).toBe(true);
    expect(regerarMusica.mock.calls[0][1]).toMatchObject({ pago: true, cotaConferida: true });
    expect(updateOrder).toHaveBeenCalledWith('o', { regravacoesDeFalha: 1 }, {});
  });

  it('não grava duas vezes, nem voz clonada, nem passa de 3', async () => {
    for (const [p, motivo] of [
      [{ ...falho, productionStatus: 'GERANDO_AUDIO' }, 'ja_gravando'],
      [{ ...falho, audioUrl: 'https://cdn/1.mp3' }, 'nao_falhou'],
      [{ ...falho, isCustomVoice: true }, 'voz'],
      [{ ...falho, regravacoesDeFalha: 3 }, 'limite'],
    ]) {
      const { r, regerarMusica } = await rodar(p);
      expect(r).toMatchObject({ ok: false, motivo });
      expect(regerarMusica).not.toHaveBeenCalled();
    }
    expect((await rodar(falho, { ok: false })).r.motivo).toBe('falha');
  });
});
