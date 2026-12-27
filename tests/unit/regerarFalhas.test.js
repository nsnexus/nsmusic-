import { describe, it, expect } from 'vitest';
import { selecionarParaRegerar, payloadDoPedido, selecionarPrevias, semOsDestaRodada, chaveCliente } from '@/lib/regerarFalhas';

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

describe('prévias de quem não pagou (26/12/2026)', () => {
  const agora = new Date('2026-12-27T04:00:00.000Z');
  const p = (id, customerPhone, extra = {}) => ({ id, customerPhone, paymentStatus: 'AGUARDANDO_PAGAMENTO', productionStatus: 'LETRA_GERADA', lyrics: 'letra', sunoError: 'kie_429', sunoErrorAt: '2026-12-27T02:00:00.000Z', createdAt: '2026-12-27T01:00:00.000Z', ...extra });

  it('uma por cliente, a mais recente, sem pagos nem quem já foi atendido', () => {
    const lista = [
      p('velho', '5511999990001'),
      p('novo', '11999990001', { createdAt: '2026-12-27T01:30:00.000Z' }),
      p('pago', '5511999990002', { paymentStatus: 'PAGO' }),
      p('bonus', '5511999990003', { isSecondGeneration: true }),
      p('voltou', '5511999990004'),
      p('semFone', ''),
      p('ok', '5511999990005'),
    ];
    expect(selecionarPrevias(lista, new Set([chaveCliente('11999990004')]), agora).map((x) => x.id)).toEqual(['novo', 'ok']);
  });

  it('o que falhou nesta rodada sai da fila', () => {
    const lista = [p('a', '1'), p('b', '2', { sunoErrorAt: '2026-12-27T03:59:00.000Z' })];
    expect(semOsDestaRodada(lista, '2026-12-27T03:58:00.000Z').map((x) => x.id)).toEqual(['a']);
    expect(semOsDestaRodada(lista, '')).toHaveLength(2);
  });
});
