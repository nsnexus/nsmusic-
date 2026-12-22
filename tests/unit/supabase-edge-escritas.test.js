import { describe, it, expect, vi, afterEach } from 'vitest';
import { NativeSupabaseClient } from '../../src/lib/supabase-edge.js';

afterEach(() => vi.unstubAllGlobals());

function cliente() {
  const chamadas = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    chamadas.push({ url: String(url), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify([{ id: 1 }]), { status: 200 });
  }));
  return { db: new NativeSupabaseClient('https://db.test', 'k'), chamadas };
}

describe('escritas do cliente PostgREST', () => {
  it('delete().eq() aplica o filtro (antes mandava DELETE sem filtro e quebrava)', async () => {
    const { db, chamadas } = cliente();
    const r = await db.from('config').delete().eq('chave', 'voiceinvite_x');
    expect(r.error).toBeNull();
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toMatchObject({ method: 'DELETE' });
    expect(chamadas[0].url).toContain('chave=eq.voiceinvite_x');
  });

  it('eq().update() continua funcionando e usa return=minimal sem select', async () => {
    const { db, chamadas } = cliente();
    await db.from('orders').eq('id', 'a').update({ x: 1 });
    expect(chamadas[0]).toMatchObject({ method: 'PATCH', body: { x: 1 } });
    expect(chamadas[0].url).toContain('id=eq.a');
    expect(chamadas[0].headers.Prefer).toBe('return=minimal');
  });

  it('update().eq().select() também e pede return=representation', async () => {
    const { db, chamadas } = cliente();
    const r = await db.from('suno_tasks').update({ retry_task_id: 't' }).eq('id', 'z').select('id');
    expect(chamadas[0].url).toMatch(/id=eq\.z/);
    expect(chamadas[0].url).toMatch(/select=id/);
    expect(chamadas[0].headers.Prefer).toBe('return=representation');
    expect(r.data).toEqual([{ id: 1 }]);
  });

  it('update/delete sem filtro são bloqueados sem chegar ao banco', async () => {
    const { db, chamadas } = cliente();
    const a = await db.from('orders').delete();
    const b = await db.from('orders').update({ x: 1 });
    expect(a.error.message).toMatch(/sem filtro/);
    expect(b.error.message).toMatch(/sem filtro/);
    expect(chamadas).toHaveLength(0);
  });

  it('upsert manda on_conflict e insert().select() funciona', async () => {
    const { db, chamadas } = cliente();
    await db.from('config').upsert({ chave: 'a' }, { onConflict: 'chave' });
    await db.from('financial_entries').insert({ v: 1 }).select('id').single();
    expect(chamadas[0].url).toContain('on_conflict=chave');
    expect(chamadas[1]).toMatchObject({ method: 'POST', body: [{ v: 1 }] });
    expect(chamadas[1].url).toContain('select=id');
    expect(chamadas[1].url).not.toContain('limit');
  });

  it('escrita sem await ainda é enviada', async () => {
    const { db, chamadas } = cliente();
    db.from('orders').eq('id', 'a').update({ y: 2 });
    await new Promise((r) => setTimeout(r, 0));
    expect(chamadas).toHaveLength(1);
  });

  it('erro HTTP volta em error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 409 })));
    const db = new NativeSupabaseClient('https://db.test', 'k');
    const r = await db.from('config').upsert({ chave: 'a' });
    expect(r.error.message).toContain('HTTP 409');
  });
});
