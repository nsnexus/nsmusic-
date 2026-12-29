import { describe, it, expect, vi, beforeEach } from 'vitest';
import { saldoGeracoesExtras } from '../../src/lib/geracoesExtrasRegras.js';

let admin;
let pedido;
const updateOrder = vi.fn(async () => ({}));
vi.mock('@/lib/auth', () => ({ requireAdmin: async () => admin }));
vi.mock('@/lib/supabaseDb', () => ({ getOrder: async () => pedido, updateOrder: (...a) => updateOrder(...a) }));
const { POST } = await import('@/app/api/admin/liberar-familia/route');

const chamar = (body) => POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  admin = { ok: true };
  pedido = { id: 'P1', customerPhone: '(31) 98241-4961', paymentStatus: 'AGUARDANDO_PAGAMENTO' };
  updateOrder.mockClear();
});

describe('liberar Pacote Família pelo painel', () => {
  it('pedido não pago: libera tudo, com 10 extras e bônus', async () => {
    expect((await chamar({ orderId: 'P1', valorTotal: 39.9 })).status).toBe(200);
    const [id, campos] = updateOrder.mock.calls[0];
    expect(id).toBe('P1');
    expect(campos).toMatchObject({
      paymentStatus: 'PAGAMENTO_APROVADO', paidSku: 'combo_familia', paidAmount: 39.9, geracoesExtras: 10,
      hasVideoAccess: true, hasCartaAccess: true, hasRetrospectivaAccess: true, segundaGeracaoDisponivel: true,
    });
    expect(campos.paidAt).toBeTruthy();
    expect(saldoGeracoesExtras({ ...pedido, ...campos })).toBe(10);
  });

  it('pedido já pago: mantém a data, não devolve a bônus e não soma duas vezes o vídeo avulso', async () => {
    pedido = { ...pedido, paymentStatus: 'PAGO', paidAt: '2026-12-01T00:00:00.000Z', segundaGeracaoUsada: true, videoPaymentId: 'tx', videoPaidAmount: 6.9, videoPaidAt: '2026-12-02T00:00:00.000Z' };
    await chamar({ orderId: 'P1', valorTotal: 39.9 });
    const campos = updateOrder.mock.calls[0][1];
    expect(campos.paidAmount).toBeCloseTo(33);
    for (const c of ['paidAt', 'videoPaidAt', 'segundaGeracaoUsada', 'segundaGeracaoDisponivel']) expect(campos).not.toHaveProperty(c);
  });

  it('recusa sem gravar: já tem pacote, bônus, geração extra, sem WhatsApp', async () => {
    const base = pedido;
    for (const extra of [{ extras: { geracoesExtras: 10 } }, { parentOrderId: 'X' }, { familiaOrderId: 'F' }, { customerPhone: '' }]) {
      pedido = { ...base, ...extra };
      expect((await chamar({ orderId: 'P1', valorTotal: 39.9 })).status).toBe(409);
    }
    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('recusa valor inválido e quem não é admin', async () => {
    for (const valorTotal of [undefined, null, '39,90', -1]) expect((await chamar({ orderId: 'P1', valorTotal })).status).toBe(400);
    admin = { ok: false, status: 401, error: 'não' };
    expect((await chamar({ orderId: 'P1', valorTotal: 39.9 })).status).toBe(401);
    expect(updateOrder).not.toHaveBeenCalled();
  });
});
