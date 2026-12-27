import { describe, it, expect } from 'vitest';
import { vagaParaBonus, camposDaVaga } from '@/lib/bonusAutomatico.js';

const pago = { id: 'pai', paymentStatus: 'PAGO', segundaGeracaoDisponivel: true, hasSecondSongAccess: true };
const pedidos = { gravada: { id: 'gravada', audioUrl: 'https://cdn/1.mp3' }, vazia: { id: 'vazia' } };
const vaga = (parent, atual = null) => vagaParaBonus(parent, atual, {}, { getOrder: async (id) => pedidos[id] || null });

describe('vaga da bônus (27/12/2026: 1 principal e 2 bônus)', () => {
  it('vale uma vez só', async () => {
    expect(await vaga(pago)).toEqual({ ok: true, comprada: false });
    expect((await vaga({ ...pago, segundaGeracaoOrderId: 'vazia' })).ok).toBe(true);
    expect((await vaga({ ...pago, segundaGeracaoOrderId: 'gravada' })).ok).toBe(false);
    expect((await vaga({ ...pago, segundaGeracaoUsada: true })).ok).toBe(false);
  });

  it('não pago, bônus e extra do Pacote Família não têm bônus', async () => {
    expect((await vaga({ ...pago, paymentStatus: 'AGUARDANDO_PAGAMENTO' })).ok).toBe(false);
    expect((await vaga({ ...pago, parentOrderId: 'x' })).ok).toBe(false);
    expect((await vaga({ ...pago, paidSku: 'geracao_extra_familia' })).ok).toBe(false);
  });

  it('segunda música paga à parte soma mais uma, também uma vez só', async () => {
    const comprou = { ...pago, segundaGeracaoUsada: true, segundaGeracaoOrderId: 'gravada', secondSongPaid: true };
    expect(await vaga(comprou)).toEqual({ ok: true, comprada: true });
    expect((await vaga({ ...comprou, segundaMusicaOrderId: 'gravada' })).ok).toBe(false);
    expect(camposDaVaga('n', { comprada: true }).segundaMusicaOrderId).toBe('n');
  });

  it('o próprio pedido ligado continua valendo', async () => {
    expect((await vaga({ ...pago, segundaGeracaoUsada: true, segundaGeracaoOrderId: 'gravada' }, 'gravada')).ok).toBe(true);
  });
});
