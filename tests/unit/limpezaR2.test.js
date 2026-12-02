import { describe, it, expect, vi } from 'vitest';
import { apagarAudiosDoPedido, varrerOrfaos } from '@/lib/limpezaR2';

function bucketFake(chaves) {
  const store = new Map(chaves.map((k) => [k, 1000]));
  return {
    store,
    list: vi.fn(async ({ prefix }) => {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix));
      return { objects: keys.map((key) => ({ key, size: store.get(key) })), truncated: false };
    }),
    delete: vi.fn(async (ks) => { for (const k of [].concat(ks)) store.delete(k); }),
  };
}

const supabaseCom = (idsExistentes) => ({
  from: () => {
    const q = { col: null, vals: [] };
    q.select = () => q;
    q.in = (col, vals) => { q.col = col; q.vals = vals; return q; };
    q.limit = async () => ({ data: q.vals.filter((v) => idsExistentes.includes(v)).map((v) => ({ [q.col]: v })), error: null });
    return q;
  },
});

describe('apagarAudiosDoPedido', () => {
  it('apaga só a pasta do pedido', async () => {
    const b = bucketFake(['audios/pedidoA1/x-v1.mp3', 'audios/pedidoA1/x-v2.mp3', 'audios/pedidoB2/y-v1.mp3']);
    const r = await apagarAudiosDoPedido(b, 'pedidoA1');
    expect(r).toEqual({ arquivos: 2, bytes: 2000 });
    expect([...b.store.keys()]).toEqual(['audios/pedidoB2/y-v1.mp3']);
  });
  it('recusa id com barra ou ..', async () => {
    const b = bucketFake(['audios/pedidoA1/x.mp3']);
    expect(await apagarAudiosDoPedido(b, '../audios')).toEqual({ arquivos: 0, bytes: 0 });
    expect(await apagarAudiosDoPedido(b, '')).toEqual({ arquivos: 0, bytes: 0 });
    expect(b.delete).not.toHaveBeenCalled();
  });
});

describe('varrerOrfaos', () => {
  const chaves = ['audios/existe01/a.mp3', 'audios/orfao001/a.mp3', 'audios/orfao001/b.mp3', 'audios/NS-ABC-1-2026/a.mp3'];
  it('simulação conta órfãos e não apaga nada', async () => {
    const b = bucketFake(chaves);
    const r = await varrerOrfaos(b, supabaseCom(['existe01', 'NS-ABC-1-2026']), { dryRun: true });
    expect(r).toMatchObject({ pastas: 3, orfas: 1, arquivos: 2, bytes: 2000, proximoCursor: null });
    expect(b.delete).not.toHaveBeenCalled();
  });
  it('apaga só os órfãos (pasta com número do pedido existente fica)', async () => {
    const b = bucketFake(chaves);
    await varrerOrfaos(b, supabaseCom(['existe01', 'NS-ABC-1-2026']), { dryRun: false });
    expect([...b.store.keys()].sort()).toEqual(['audios/NS-ABC-1-2026/a.mp3', 'audios/existe01/a.mp3']);
  });
});

describe('varrerOrfaos leve', () => {
  it('uma listagem e um delete por página, não uma listagem por pasta', async () => {
    const chaves = Array.from({ length: 300 }, (_, i) => `audios/orfao${String(i).padStart(4, '0')}/a.mp3`);
    const b = bucketFake(chaves);
    const r = await varrerOrfaos(b, supabaseCom([]), { dryRun: false });
    expect(r.orfas).toBe(300);
    expect(b.list).toHaveBeenCalledTimes(1);
    expect(b.delete).toHaveBeenCalledTimes(1);
    expect(b.store.size).toBe(0);
  });
});

