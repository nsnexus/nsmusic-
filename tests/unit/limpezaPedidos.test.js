import { describe, it, expect, vi } from 'vitest';

let linhas = [];
const apagados = [];
vi.mock('@/lib/supabase-edge', () => ({
  getSupabaseEdge: () => ({
    from: () => {
      const q = {};
      for (const m of ['select', 'lt', 'is', 'in', 'eq']) q[m] = () => q;
      q.limit = async () => ({ data: linhas, error: null });
      // delete().eq() é aguardado direto (pedido) ou seguido de .select() (suno_tasks).
      q.delete = () => ({ eq: (_c, id) => { apagados.push(id); const p = Promise.resolve({ data: [] }); p.select = async () => ({ data: [] }); return p; } });
      return q;
    },
  }),
}));
vi.mock('@/lib/supabaseDb', () => ({ updateOrder: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabaseSync', () => ({ mapSupabaseOrderToFirestore: (r) => r }));
vi.mock('@/lib/stats', () => ({ consolidateOrders: vi.fn(async (l) => ({ consolidated: l.length })) }));

const { runCleanup } = await import('@/lib/limpezaPedidos');

describe('runCleanup', () => {
  it('apaga as músicas do R2 do pedido não pago e mantém as do pago', async () => {
    const store = new Map([
      ['audios/naopago01/a-v1.mp3', 500], ['audios/naopago01/a-v2.mp3', 500], ['audios/pago00001/a-v1.mp3', 500],
    ]);
    const bucket = {
      list: async ({ prefix }) => ({ objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: store.get(key) })), truncated: false }),
      delete: async (ks) => { for (const k of [].concat(ks)) store.delete(k); },
    };
    linhas = [
      { id: 'naopago01', paymentStatus: 'AGUARDANDO_PAGAMENTO', productionStatus: 'AUDIO_GERADO', statsConsolidated: true, createdAt: '2026-11-01T00:00:00Z' },
      { id: 'pago00001', paymentStatus: 'PAGO', productionStatus: 'AUDIO_GERADO', statsConsolidated: true, createdAt: '2026-11-01T00:00:00Z' },
    ];
    const r = await runCleanup({ nsmusic_media: bucket }, { dryRun: false });
    expect(r.ordersDeleted).toBe(1);
    expect(r.audioFilesDeleted).toBe(2);
    expect(r.audioBytesDeleted).toBe(1000);
    expect([...store.keys()]).toEqual(['audios/pago00001/a-v1.mp3']);
  });
});
