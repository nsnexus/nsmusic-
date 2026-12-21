import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NativeSupabaseClient } from '@/lib/supabase-edge';

const originais = { fetch: global.fetch, window: global.window, localStorage: global.localStorage, CustomEvent: global.CustomEvent };
let guardado;
beforeEach(() => {
  guardado = new Map([['supabase_auth_token', 'velho'], ['supabase_auth_refresh_token', 'r1']]);
  global.localStorage = { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v), removeItem: (k) => guardado.delete(k) };
  global.window = { dispatchEvent: vi.fn(), localStorage: global.localStorage };
});
afterEach(() => { Object.assign(global, originais); });
const cliente = () => new NativeSupabaseClient('https://t.supabase.co', 'k');

describe('renovação da sessão do painel', () => {
  it('servidor fora do ar ou sem resposta não desloga', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => null });
    await cliente().auth.refreshSession();
    global.fetch = vi.fn().mockRejectedValue(new Error('timeout'));
    await cliente().auth.refreshSession();
    expect(guardado.get('supabase_auth_token')).toBe('velho');
  });
  it('sessão recusada de verdade desloga', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ msg: 'invalid' }) });
    await cliente().auth.refreshSession();
    expect(guardado.has('supabase_auth_token')).toBe(false);
  });
  it('renovações ao mesmo tempo usam o refresh token uma vez só', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ access_token: 'novo', refresh_token: 'r2', user: { id: 'u' } }) });
    const c = cliente();
    await Promise.all([c.auth.refreshSession(), c.auth.refreshSession(), c.auth.refreshSession()]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(guardado.get('supabase_auth_token')).toBe('novo');
  });
});
