import { describe, it, expect } from 'vitest';
import { selecionarParaRegerar, payloadDoPedido } from '@/lib/regerarFalhas';

describe('gerar de novo os pedidos que falharam (08/12/2026)', () => {
  const agora = new Date('2026-12-08T22:10:00.000Z');
  const base = { id: 'a', paymentStatus: 'PAGO', productionStatus: 'LETRA_GERADA', lyrics: 'letra', sunoError: 'kie_530', sunoErrorAt: '2026-12-08T21:00:00.000Z' };

  it('pega só pago (ou bônus), com letra, sem música, falha nas últimas 24 h', () => {
    const lista = [
      base,
      { ...base, id: 'b', paymentStatus: 'AGUARDANDO_PAGAMENTO' },
      { ...base, id: 'c', paymentStatus: 'AGUARDANDO_PAGAMENTO', isSecondGeneration: true },
      { ...base, id: 'd', audioUrl: 'https://x/a.mp3' },
      { ...base, id: 'e', productionStatus: 'GERANDO_AUDIO' },
      { ...base, id: 'f', lyrics: '' },
      { ...base, id: 'g', sunoErrorAt: '2026-12-06T10:00:00.000Z' },
      { ...base, id: 'h', deletedAt: '2026-12-08T20:00:00.000Z' },
      { ...base, id: 'i', sunoError: null },
    ];
    expect(selecionarParaRegerar(lista, agora).map((p) => p.id)).toEqual(['a', 'c']);
  });

  it('usa as tags salvas; sem elas, monta pelo estilo', () => {
    expect(payloadDoPedido({ lyrics: 'L', sunoPrompt: 'forró, male vocal' })).toEqual({ prompt: 'L', tags: 'forró, male vocal' });
    expect(payloadDoPedido({ lyrics: 'L', musicStyle: 'Pop' }).tags).toMatch(/brazilian portuguese lyrics/);
  });
});
