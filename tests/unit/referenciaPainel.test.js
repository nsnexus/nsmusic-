import { describe, expect, it } from 'vitest';
import { totaisDoPainel, plataformasNaEscala } from '../../src/lib/referenciaPainel.js';
import { somarPlataformas } from '../../src/lib/dashboardAgregados.js';

const painel = {
  mes: { mes: '2026-12', faturamento: 520, vendas: 40, dias: [{ dia: '2026-12-27', faturamento: 25, vendas: 2, anuncios: 15, kie: 2, whatsapp: 1, lucro: 7 }, { dia: '2026-12-26', faturamento: 9, vendas: 1, kie: null }] },
  anuncios: { mes: 320, lucroMes: 165 },
  custos: { mes: { kie: 30, whatsapp: 5 } },
};
const lista = [
  { key: 'facebook_ads', faturamento: 360, pedidosPagos: 27, gastoKie: 18, gastoWhatsApp: 3 },
  { key: 'tiktok_ads', faturamento: 40, pedidosPagos: 3, gastoKie: 2, gastoWhatsApp: 1 },
];

describe('card por plataforma usa os totais do quadro principal', () => {
  it('mês e dia', () => {
    expect(totaisDoPainel(painel, { mes: '2026-12' })).toEqual({ faturamento: 520, vendas: 40, anuncios: 320, kie: 30, whatsapp: 5, lucro: 165 });
    expect(totaisDoPainel(painel, { mes: '2026-12', dia: '2026-12-27' }).lucro).toBe(7);
  });
  it('sem dados para o período, não inventa', () => {
    expect(totaisDoPainel(painel, { mes: '2026-11' })).toBeNull();
    expect(totaisDoPainel(painel, { mes: '2026-12', dia: '2026-12-26' })).toBeNull();
    expect(totaisDoPainel(null, { mes: '2026-12' })).toBeNull();
  });
  it('mantém a proporção e fecha com o total', () => {
    const { plataformas, totais } = somarPlataformas([plataformasNaEscala(lista, totaisDoPainel(painel, { mes: '2026-12' }))]);
    expect(totais).toMatchObject({ faturamento: 520, pedidosPagos: 40, gastoKie: 30, gastoWhatsApp: 5 });
    expect(plataformas.find((p) => p.key === 'facebook_ads')).toMatchObject({ faturamento: 468, percFaturamento: 90 });
  });
});
