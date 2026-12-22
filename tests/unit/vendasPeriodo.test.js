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

describe('calcularVendas — dias fechados contados com a conta de hoje (08/12/2026)', () => {
  // Painel mostrava 01/12 com 0 vendas e 04/12 com 28 (linhas ruins da metricas_diarias).
  function banco({ tabela = [], cache = null, pagos = {} } = {}) {
    const gravados = [];
    const supabase = {
      from: (t) => {
        const q = { filtros: [] };
        for (const m of ['select', 'is', 'in', 'gte', 'lt', 'or', 'order', 'eq', 'limit']) q[m] = (...a) => { q.filtros.push([m, ...a]); return q; };
        q.upsert = (linha) => { gravados.push({ t, linha }); return Promise.resolve({ error: null }); };
        q.range = (from) => {
          const ini = q.filtros.find((f) => f[0] === 'gte' && f[1] === 'paid_at')?.[2];
          if (from !== 0 || !ini) return Promise.resolve({ data: [], error: null });
          const fim = q.filtros.find((f) => f[0] === 'lt' && f[1] === 'paid_at')?.[2];
          const linhas = Object.values(pagos).flat().filter((l) => l.paid_at >= ini && l.paid_at < fim);
          return Promise.resolve({ data: linhas, error: null });
        };
        q.then = (res, rej) => Promise.resolve({
          data: t === 'metricas_diarias' ? tabela : (t === 'config' && cache ? [{ valor: cache }] : []),
          error: null,
        }).then(res, rej);
        return q;
      },
    };
    return { supabase, gravados };
  }
  const venda = (id, paidAt) => ({ id, payment_status: 'PAGO', paid_at: paidAt, created_at: paidAt, x_paidAmount: 10 });
  const agora = new Date('2026-12-08T11:47:00.000Z'); // 08:47 em Brasília

  it('reconta o dia fechado errado da tabela pelos pedidos pagos', async () => {
    const { supabase, gravados } = banco({
      tabela: [{ dia: '2026-12-06', faturamento: 0, vendas: 0, calculado_em: '2026-12-09T00:00:00.000Z', detalhes: { v: 1 } }],
      pagos: { d6: [venda('a', '2026-12-06T15:00:00.000Z'), venda('b', '2026-12-06T20:00:00.000Z')] },
    });
    const r = await calcularVendas(supabase, agora);
    expect(r.mes.dias.find((d) => d.dia === '2026-12-06')).toMatchObject({ vendas: 2, faturamento: 20 });
    const salvo = gravados.find((g) => g.t === 'config');
    expect(salvo.linha.valor.dias['2026-12-06']).toMatchObject({ vendas: 2, faturamento: 20 });
  });

  it('dias ainda não recontados aparecem como pendentes e com o número antigo', async () => {
    const { supabase } = banco({ tabela: [{ dia: '2026-12-01', faturamento: 5, vendas: 1 }] });
    const r = await calcularVendas(supabase, agora);
    // Recontou 06 e 05 nesta chamada; 01 fica para as próximas.
    expect(r.mes.dias.find((d) => d.dia === '2026-12-01')).toMatchObject({ vendas: 1, pendente: true });
    expect(r.mes.dias.find((d) => d.dia === '2026-12-06').pendente).toBeUndefined();
    expect(r.mes.diasPendentes).toBe(4); // 01, 02, 03, 04
  });

  it('usa o que já foi contado depois do fim do dia, sem consultar de novo', async () => {
    const cache = { dias: { '2026-12-04': { faturamento: 12000, vendas: 1000, calculadoEm: '2026-12-06T10:00:00.000Z' } } };
    const { supabase } = banco({ cache });
    const r = await calcularVendas(supabase, agora, { maxDiasFechados: 0 });
    expect(r.mes.dias.find((d) => d.dia === '2026-12-04')).toMatchObject({ vendas: 1000, faturamento: 12000 });
  });

  it('número contado enquanto o dia ainda estava aberto não vale', async () => {
    const cache = { dias: { '2026-12-04': { faturamento: 300, vendas: 28, calculadoEm: '2026-12-04T05:00:00.000Z' } } };
    const { supabase } = banco({ cache, pagos: { d4: [venda('x', '2026-12-04T18:00:00.000Z')] } });
    const r = await calcularVendas(supabase, agora, { maxDiasFechados: 6 });
    expect(r.mes.dias.find((d) => d.dia === '2026-12-04')).toMatchObject({ vendas: 1, faturamento: 10 });
    expect(r.mes.diasPendentes).toBe(0);
  });
});

describe('calcularVendas — caminho rápido via RPC vendas_por_dia', () => {
  it('usa o resultado agregado da RPC sem tocar em orders', async () => {
    const from = vi.fn(() => { throw new Error('não deveria ler orders'); });
    const rpc = vi.fn(async () => ({
      data: [
        { dia: '2026-12-20', faturamento: 28231.14, vendas: 2300 },
        { dia: '2026-12-21', faturamento: 26100.5, vendas: 2150 },
        { dia: '2026-12-22', faturamento: 14500.25, vendas: 1200 },
      ],
      error: null,
    }));
    const r = await calcularVendas({ from, rpc }, new Date('2026-12-22T18:45:00.000Z'));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(from).not.toHaveBeenCalled();
    expect(r.fonte).toBe('payments_rpc');
    expect(r.hoje).toMatchObject({ dia: '2026-12-22', faturamento: 14500.25, vendas: 1200 });
    expect(r.ontem).toMatchObject({ dia: '2026-12-21', faturamento: 26100.5, vendas: 2150 });
    expect(r.mes.faturamento).toBe(68831.89);
    expect(r.mes.vendas).toBe(5650);
    expect(r.mes.diasPendentes).toBe(0);
  });
});
