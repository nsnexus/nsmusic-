import { describe, it, expect, vi } from 'vitest';
import { somarPorDia, calcularVendas } from '@/lib/vendasPeriodo';

// Pedidos já no relógio de SP (como saem de buscarPedidosDoMes).
const pago = (id, paidAt, extra = {}) => ({ id, paymentStatus: 'PAGAMENTO_APROVADO', paidAt, createdAt: paidAt, paidAmount: 9.99, ...extra });

describe('somarPorDia', () => {
  it('soma faturamento e vendas por dia do pagamento', () => {
    const r = somarPorDia([
      pago('a', '2026-11-30T10:00:00.000Z'),
      pago('b', '2026-11-30T15:00:00.000Z', { paidAmount: 16.9 }),
      pago('c', '2026-11-29T09:00:00.000Z'),
    ], '2026-11');
    expect(r['2026-11-30']).toEqual({ faturamento: 26.89, vendas: 2 });
    expect(r['2026-11-29']).toEqual({ faturamento: 9.99, vendas: 1 });
  });

  it('add-on pago em outro dia entra no dia do add-on', () => {
    const r = somarPorDia([
      pago('a', '2026-11-28T10:00:00.000Z', { videoPaymentId: 'v1', hasVideoAccess: true, videoPaidAt: '2026-11-30T12:00:00.000Z', videoPaidAmount: 6.9 }),
    ], '2026-11');
    expect(r['2026-11-28'].faturamento).toBe(9.99);
    expect(r['2026-11-30'].faturamento).toBe(6.9);
  });

  it('ignora pedido não pago e de outro mês', () => {
    const r = somarPorDia([
      { id: 'x', paymentStatus: 'AGUARDANDO_PAGAMENTO', createdAt: '2026-11-30T10:00:00.000Z' },
      pago('y', '2026-10-31T10:00:00.000Z'),
    ], '2026-11');
    expect(r).toEqual({});
  });
});

describe('calcularVendas', () => {
  it('monta hoje, ontem e o mês só com pedidos pagos', async () => {
    const linhas = [
      { id: 'a', payment_status: 'PAGO', paid_at: '2026-11-30T13:00:00.000Z', created_at: '2026-11-30T12:50:00.000Z', x_paidAmount: 9.99 },
      { id: 'b', payment_status: 'PAGO', paid_at: '2026-11-29T13:00:00.000Z', created_at: '2026-11-29T12:50:00.000Z', x_paidAmount: 16.9 },
    ];
    const consultas = [];
    const builder = () => {
      const q = { filtros: [] };
      for (const m of ['select', 'is', 'in', 'gte', 'lt', 'or', 'order']) q[m] = (...a) => { q.filtros.push([m, ...a]); return q; };
      q.range = (from) => { consultas.push(q.filtros); const porPaidAt = q.filtros.some((f) => f[0] === 'gte' && f[1] === 'paid_at'); return Promise.resolve({ data: from === 0 && porPaidAt ? linhas : [], error: null }); };
      return q;
    };
    const supabase = { from: vi.fn(() => builder()) };
    const r = await calcularVendas(supabase, new Date('2026-11-30T19:00:00.000Z'));
    expect(r.hoje).toMatchObject({ dia: '2026-11-30', faturamento: 9.99, vendas: 1 });
    expect(r.ontem).toMatchObject({ dia: '2026-11-29', faturamento: 16.9, vendas: 1 });
    expect(r.mes).toMatchObject({ mes: '2026-11', faturamento: 26.89, vendas: 2 });
    expect(r.mes.dias[0].dia).toBe('2026-11-30');
    expect(r.mes.dias).toHaveLength(30);
    // A consulta principal filtra pagos pelo paid_at (índice), não baixa todos os pedidos criados.
    expect(consultas.some((f) => f.some((x) => x[0] === 'in' && x[1] === 'payment_status'))).toBe(true);
  });
});

describe('calcularVendas com dias fechados na tabela', () => {
  it('usa a tabela para dias fechados e conta ao vivo só os dias recentes', async () => {
    const tabela = [
      { dia: '2026-11-10', faturamento: 1000, vendas: 100, calculado_em: '2026-11-13T00:00:00.000Z', detalhes: { v: 1 } },
    ];
    const pedidosHoje = [{ id: 'h', payment_status: 'PAGO', paid_at: '2026-11-30T13:00:00.000Z', created_at: '2026-11-30T12:00:00.000Z', x_paidAmount: 9.99 }];
    let gtePaidAt = null;
    const supabase = {
      from: (t) => {
        const q = { filtros: [] };
        for (const m of ['select', 'is', 'in', 'gte', 'lt', 'or', 'order']) q[m] = (...a) => { q.filtros.push([m, ...a]); if (m === 'gte' && a[0] === 'paid_at') gtePaidAt = a[1]; return q; };
        q.range = (from) => Promise.resolve({ data: from === 0 && q.filtros.some((f) => f[1] === 'paid_at') ? pedidosHoje : [], error: null });
        q.then = (res) => res({ data: t === 'metricas_diarias' ? tabela : [], error: null });
        return q;
      },
    };
    const { calcularVendas: calc } = await import('@/lib/vendasPeriodo');
    const r = await calc(supabase, new Date('2026-11-30T19:00:00.000Z'));
    expect(r.mes.dias.find((d) => d.dia === '2026-11-10')).toMatchObject({ faturamento: 1000, vendas: 100 });
    expect(r.hoje).toMatchObject({ faturamento: 9.99, vendas: 1 });
    expect(r.mes.faturamento).toBe(1009.99);
    // Busca ao vivo começa poucos dias antes de hoje, não no dia 1.
    expect(gtePaidAt >= '2026-11-26').toBe(true);
  });
});
