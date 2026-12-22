import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const store = {};
vi.mock('@/lib/supabase-edge.js', () => ({
  getSupabaseEdge: () => ({
    from: () => {
      let chave = null;
      const q = {
        select: () => q,
        eq: (_c, v) => { chave = v; return q; },
        maybeSingle: async () => ({ data: store[chave] ? { valor: store[chave] } : null, error: null }),
        upsert: async (row) => { store[row.chave] = row.valor; return { error: null }; },
      };
      return q;
    },
  }),
}));

const { executarDm } = await import('@/lib/dmAutomacao');

const AGORA = Date.now();
const iso = (minAtras) => new Date(AGORA - minAtras * 60000).toISOString();
let enviados;

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  store.instagram_automation = { accessToken: 'tok-usuario', igUserId: '22222' };
  store.site = { whatsappSuporte: '5594991081351' };
  store.meta_dm_automation = { instagramLigado: true, instagramLigadoEm: iso(600), facebookLigado: true, facebookLigadoEm: iso(600) };
  enviados = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const u = new URL(url);
    const ok = (json) => ({ ok: true, status: 200, json: async () => json });
    if (u.pathname.endsWith('/me/accounts')) {
      return ok({ data: [{ id: '11111', name: 'NS Music', access_token: 'tok-pagina', instagram_business_account: { id: '22222' } }] });
    }
    if (u.pathname.endsWith('/11111/conversations')) {
      expect(init.headers.Authorization).toBe('Bearer tok-pagina');
      if (u.searchParams.get('platform') === 'instagram') {
        return ok({ data: [
          { id: 'ig1', messages: { data: [{ id: 'm1', from: { id: '90001', username: 'cliente' }, created_time: iso(3), message: 'quanto custa?' }] } },
          { id: 'ig2', messages: { data: [{ id: 'm2', from: { id: '22222', username: 'nsmusic' }, created_time: iso(1) }, { id: 'm3', from: { id: '90002' }, created_time: iso(4) }] } },
        ] });
      }
      return ok({ data: [{ id: 'fb1', messages: { data: [{ id: 'm4', from: { id: '90003', name: 'Ana' }, created_time: iso(8), message: 'oi' }] } }] });
    }
    if (u.pathname.endsWith('/11111/messages')) {
      const body = new URLSearchParams(init.body);
      enviados.push({ para: JSON.parse(body.get('recipient')).id, texto: JSON.parse(body.get('message')).text, tipo: body.get('messaging_type') });
      return ok({ message_id: 'mid' });
    }
    return { ok: false, status: 404, json: async () => ({ error: { message: 'não', code: 100 } }) };
  }));
});

afterEach(() => vi.unstubAllGlobals());

describe('executarDm', () => {
  it('responde só quem precisa, nas duas redes, e não repete na passada seguinte', async () => {
    const r = await executarDm({ env: {} });
    expect(r.ok).toBe(true);
    expect(enviados.map((e) => e.para).sort()).toEqual(['90001', '90003']);
    expect(enviados[0].texto).toContain('nsmusic.ia.br/whatsapp?direto=1');
    expect(enviados[0].tipo).toBe('RESPONSE');
    expect(Object.keys(store.meta_dm_automation_state.respondidas).sort()).toEqual(['fb1', 'ig1']);

    enviados = [];
    await executarDm({ env: {} });
    expect(enviados).toEqual([]);
  });

  it('teste (simular) não envia nem grava estado', async () => {
    store.meta_dm_automation = {};
    const r = await executarDm({ env: {}, simular: true });
    expect(r.acoes.map((a) => a.resultado)).toEqual(['responderia', 'responderia']);
    expect(enviados).toEqual([]);
    expect(store.meta_dm_automation_state).toBeUndefined();
  });

  it('desligado não chama a Meta', async () => {
    store.meta_dm_automation = {};
    const r = await executarDm({ env: {} });
    expect(r.motivo).toBe('desligada');
    expect(fetch).not.toHaveBeenCalled();
  });
});
