import { describe, it, expect, vi } from 'vitest';
import { buscarAjustesPorDia, somarAjustesNoPainel } from '@/lib/ajustesVendidos';

function banco(linhas, error = null) {
  const filtros = [];
  const q = {};
  for (const m of ['select', 'eq', 'gte', 'lt', 'order']) q[m] = (...a) => { filtros.push([m, ...a]); return q; };
  q.range = async (a, b) => ({ data: error ? null : linhas.slice(a, b + 1), error });
  return { filtros, from: () => q };
}

describe('buscarAjustesPorDia', () => {
  it('soma por dia de Brasília, só os confirmados, passando de mil', async () => {
    const db = banco([
      ...Array.from({ length: 1100 }, () => ({ created_at: '2026-12-20T15:00:00Z', expected_amount: '1.99' })),
      { created_at: '2026-12-21T02:30:00Z', expected_amount: '1.00' }, // 23h30 do dia 20
      { created_at: '2026-12-21T03:30:00Z', expected_amount: '1.99' },
    ]);
    expect(await buscarAjustesPorDia(db, '2026-12-01', '2026-12-21')).toEqual({ '2026-12-20': { qtd: 1101, valor: 2190 }, '2026-12-21': { qtd: 1, valor: 1.99 } });
    expect(db.filtros).toContainEqual(['eq', 'provider', 'efi_ajuste_aplicado']);
    expect(db.filtros).toContainEqual(['lt', 'created_at', '2026-12-22T03:00:00.000Z']);
  });
  it('banco falhou: devolve null, não zero', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await buscarAjustesPorDia(banco([], { message: 'timeout' }), '2026-12-01', '2026-12-21')).toBeNull();
  });
});

describe('somarAjustesNoPainel', () => {
  const v = {
    hoje: { dia: '2026-12-02', faturamento: 100, vendas: 5, ticketMedio: 20 }, ontem: { dia: '2026-12-01', faturamento: 50, vendas: 2, ticketMedio: 25 },
    mes: { mes: '2026-12', faturamento: 150, vendas: 7, ticketMedio: 21.43, mediaPorDia: 50, dias: [{ dia: '2026-12-02', faturamento: 100, vendas: 5 }, { dia: '2026-12-01', faturamento: 50, vendas: 2 }] },
  };
  it('entra no faturamento sem virar venda', () => {
    const r = somarAjustesNoPainel(v, { '2026-12-02': { qtd: 2, valor: 3.98 }, '2026-12-01': { qtd: 1, valor: 1.99 } });
    expect(r.hoje).toMatchObject({ faturamento: 103.98, faturamentoPedidos: 100, vendas: 5, ticketMedio: 20, ajustes: { qtd: 2 } });
    expect(r.mes).toMatchObject({ faturamento: 155.97, vendas: 7, mediaPorDia: 51.99, ajustes: { qtd: 3, valor: 5.97 } });
  });
  it('sem a contagem, o painel fica como estava', () => expect(somarAjustesNoPainel(v, null)).toBe(v));
});
