import { describe, it, expect, vi, beforeEach } from 'vitest';
import { bancoPedidos, pedido, bucketFake } from './_bancoPedidos.js';

let banco;
vi.mock('@/lib/supabase-edge', () => ({ getSupabaseEdge: () => banco }));
vi.mock('@/lib/supabaseDb', () => ({ updateOrder: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabaseSync', () => ({ mapSupabaseOrderToFirestore: (r) => r }));
vi.mock('@/lib/stats', () => ({ consolidateOrders: vi.fn(async (l) => ({ consolidated: l.length })) }));
const { runCleanup } = await import('@/lib/limpezaPedidos');

const VELHO = '2026-01-01T00:00:00Z';
const pago = { payment_status: 'PAGO', paid_at: VELHO };
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });

describe('runCleanup', () => {
  it('apaga o não pago e as músicas dele; mantém o pago', async () => {
    const bucket = bucketFake(['audios/naopago01/a-v1.mp3', 'audios/naopago01/a-v2.mp3', 'audios/pago00001/a-v1.mp3']);
    banco = bancoPedidos({ orders: [pedido('naopago01', VELHO), pedido('pago00001', VELHO, pago)], suno_tasks: [{ id: 't', order_id: 'naopago01' }] });
    const r = await runCleanup({ nsmusic_media: bucket }, { dryRun: false });
    expect(r).toMatchObject({ ordersDeleted: 1, audioFilesDeleted: 2, audioBytesDeleted: 2000 });
    expect([...bucket.store.keys()]).toEqual(['audios/pago00001/a-v1.mp3']);
    expect(banco.tabelas.suno_tasks).toEqual([]);
  });

  it('não trava quando os pedidos mais antigos são todos pagos ou protegidos', async () => {
    const pagos = Array.from({ length: 20 }, (_, i) => pedido(`pago${String(i).padStart(5, '0')}`, `2026-01-01T00:00:${String(i).padStart(2, '0')}Z`, pago));
    const bonus = Array.from({ length: 12 }, (_, i) => pedido(`bonus${String(i).padStart(4, '0')}`, `2026-01-02T00:00:${String(i).padStart(2, '0')}Z`, { extras: { parentOrderId: 'pago00001' } }));
    banco = bancoPedidos({ orders: [...pagos, ...bonus, pedido('naopago01', '2026-01-03T00:00:00Z')], suno_tasks: [] });
    const r = await runCleanup({ nsmusic_media: bucketFake([]) }, { dryRun: false, limite: 5 });
    expect(r.ordersDeleted).toBe(1);
    expect(banco.tabelas.orders).toHaveLength(32);
  });

  it('pedido novo fica; pedido que o banco recusa apagar mantém as músicas e não derruba os outros', async () => {
    const bucket = bucketFake(['audios/preso0001/a.mp3', 'audios/livre0001/a.mp3', 'audios/novo00001/a.mp3']);
    banco = bancoPedidos({ orders: [pedido('preso0001', VELHO), pedido('livre0001', VELHO), pedido('novo00001', new Date().toISOString())], suno_tasks: [] }, { recusar: new Set(['preso0001']) });
    const r = await runCleanup({ nsmusic_media: bucket }, { dryRun: false });
    expect(r).toMatchObject({ ordersDeleted: 1, errors: 1 });
    expect([...bucket.store.keys()]).toEqual(['audios/preso0001/a.mp3', 'audios/novo00001/a.mp3']);
  });
});
