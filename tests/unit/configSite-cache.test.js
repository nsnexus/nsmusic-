import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let resposta;
vi.mock('@/lib/supabase-edge.js', () => ({
  getSupabaseEdge: () => ({ from: () => ({ select() { return this; }, eq() { return this; }, async maybeSingle() { return resposta; } }) }),
}));
const { lerConfigSite, invalidarCacheConfigSite } = await import('@/lib/configSite');

const boa = { data: { valor: { efiPrimaryAccount: 'fallback' } }, error: null };
const falha = { data: null, error: { message: 'timeout' } };

describe('cache de config/site quando o banco falha', () => {
  beforeEach(() => { vi.useFakeTimers(); invalidarCacheConfigSite(); });
  afterEach(() => vi.useRealTimers());

  it('falha não guarda o padrão: a leitura seguinte já pega a conta certa', async () => {
    resposta = falha;
    expect((await lerConfigSite({})).efiPrimaryAccount).toBe('primary');
    resposta = boa;
    expect((await lerConfigSite({})).efiPrimaryAccount).toBe('fallback');
  });

  it('com cache vencido, falha mantém a última configuração boa', async () => {
    resposta = boa;
    await lerConfigSite({});
    vi.advanceTimersByTime(60_000);
    resposta = falha;
    expect((await lerConfigSite({})).efiPrimaryAccount).toBe('fallback');
  });
});
