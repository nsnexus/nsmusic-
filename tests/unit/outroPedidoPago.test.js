import { describe, it, expect, vi } from 'vitest';

let pedidos = [];
vi.mock('@/lib/orderLookup.js', () => ({ findOrdersByPhone: async () => pedidos, findRecentOrderByPhone: async () => pedidos[0] || null }));

const { outroPedidoPago } = await import('@/lib/agentTools');

const naoPago = { id: 'genilson', customerPhone: '75991723242', paymentStatus: 'AGUARDANDO_PAGAMENTO', createdAt: '2026-12-19T21:17:00Z' };

describe('outroPedidoPago (caso Maria, 20/12/2026)', () => {
  it('acha o pedido novo pago pelo mesmo número', async () => {
    pedidos = [
      { id: 'theo', orderNumber: 'NS-MXWK7V40', paymentStatus: 'PAGAMENTO_APROVADO', createdAt: '2026-12-20T21:51:00Z' },
      naoPago,
      { id: 'henrique', paymentStatus: 'PAGAMENTO_APROVADO', createdAt: '2026-10-05T00:01:00Z' },
    ];
    expect((await outroPedidoPago(naoPago))?.id).toBe('theo');
  });

  it('pedido pago ANTIGO não conta (o cliente pode estar falando do novo)', async () => {
    pedidos = [naoPago, { id: 'henrique', paymentStatus: 'PAGAMENTO_APROVADO', createdAt: '2026-10-05T00:01:00Z' }];
    expect(await outroPedidoPago(naoPago)).toBe(null);
  });
});
