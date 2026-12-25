import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchMetaDailySpend } from '@/lib/adsSpend.js';

afterEach(() => vi.unstubAllGlobals());

describe('gasto da Meta em reais', () => {
  it('conta em dólar entra com o IOF do cartão e fora dos 13,8%; conta em reais não paga IOF', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('bcb.gov.br')) return new Response(JSON.stringify([{ data: '18/12/2026', valor: '5' }, { data: '21/12/2026', valor: '9' }]));
      const moeda = u.includes('act_1') ? 'USD' : 'BRL';
      return new Response(JSON.stringify({ data: [{ date_start: '2026-12-20', spend: '100', account_currency: moeda }] }));
    }));
    const r = await fetchMetaDailySpend({ since: '2026-12-20', until: '2026-12-20' }, { META_AD_ACCOUNT_ID: '1,2', META_MARKETING_ACCESS_TOKEN: 'tokenteste' });
    expect(r.total).toBeCloseTo(100 * 5 * 1.04 * 1.035 + 100, 2);
    expect(r.totalTaxable).toBe(100);
  });
});
