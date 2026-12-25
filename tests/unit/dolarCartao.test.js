import { describe, it, expect, vi } from 'vitest';
import { ptaxPorDia, dolarNoCartao, custoKiePorGeracao, PTAX_RESERVA, SPREAD_CARTAO } from '@/lib/dolarCartao.js';

const bcb = [['11/12/2026', '5.7407'], ['14/12/2026', '5.7686'], ['18/12/2026', '5.6807'], ['23/12/2026', '5.6568'], ['24/12/2026', '5.6779']]
  .map(([data, valor]) => ({ data, valor }));
const responde = () => vi.fn(async () => new Response(JSON.stringify(bcb)));

describe('dólar no cartão', () => {
  it('bate com a fatura: PTAX do último dia útil + 4%', async () => {
    const ptax = await ptaxPorDia('2026-12-11', '2026-12-24', { fetchImpl: responde() });
    const cem = (dia) => Math.round(100 * ptax(dia) * (1 + SPREAD_CARTAO) * 100) / 100;
    expect(cem('2026-12-24')).toBe(588.31);
    expect(cem('2026-12-20')).toBe(590.79);
    expect(cem('2026-12-13')).toBe(597.03); // domingo: vale a sexta
  });
  it('Kie: 12 créditos do pacote de US$ 1.250 custam uns 33 centavos', () => {
    expect(custoKiePorGeracao(5.6568)).toBeCloseTo(0.3321, 4);
    // Recarga de 24/12: R$ 7.353,84 + R$ 257,38 de IOF por 275.000 créditos.
    expect(dolarNoCartao(5.6568) * 1250).toBeCloseTo(7353.84 + 257.38, 0);
  });
  it('Banco Central fora do ar: usa a reserva em vez de derrubar o painel', async () => {
    const fora = vi.fn(async () => { throw new Error('fora'); });
    const ptax = await ptaxPorDia('2026-11-01', '2026-11-02', { fetchImpl: fora });
    expect(ptax('2026-11-02')).toBe(PTAX_RESERVA);
    await ptaxPorDia('2026-11-01', '2026-11-02', { fetchImpl: fora });
    expect(fora).toHaveBeenCalledTimes(1); // não espera o prazo de novo a cada linha
  });
});
