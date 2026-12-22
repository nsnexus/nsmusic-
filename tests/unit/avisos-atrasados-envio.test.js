import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NativeSupabaseClient } from '@/lib/supabase-edge';

// Usa o cliente de banco de VERDADE (só o fetch é falso): o mock escondia que `.not()` não existia.
const cliente = new NativeSupabaseClient('https://db.test', 'k');
vi.mock('@/lib/supabase-edge.js', async (original) => ({ ...(await original()), getSupabaseEdge: () => cliente }));
const notifyMusicReady = vi.fn(async () => ({ sent: true }));
const notifyPaymentApproved = vi.fn(async () => ({ success: true }));
vi.mock('@/lib/db.js', () => ({ notifyMusicReady }));
vi.mock('@/lib/payments.js', () => ({ notifyPaymentApproved }));
const { enviarAvisosAtrasados } = await import('@/lib/avisosAtrasados');

const agora = new Date('2026-12-22T21:00:00.000Z');
const min = (m) => new Date(agora.getTime() - m * 60000).toISOString();
let inicio; let urls;

beforeEach(() => {
  urls = [];
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/config')) {
      if (init.method === 'POST') { inicio = JSON.parse(init.body)[0].valor.desde; return new Response(null, { status: 201 }); }
      if (inicio === 'erro') return new Response('timeout', { status: 500 });
      return Response.json(inicio ? [{ valor: { desde: inicio } }] : []);
    }
    urls.push(u);
    return Response.json(u.searchParams.has('payment_whatsapp_sent') ? [{ id: 'pago', paid_at: min(20) }] : [{ id: 'pronta', created_at: min(40) }]);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('enviarAvisosAtrasados', () => {
  it('monta a consulta com not.is.null e reenvia os dois avisos', async () => {
    inicio = min(24 * 60);
    expect(await enviarAvisosAtrasados({}, agora)).toEqual({ musica: 1, pagamento: 1 });
    expect(urls[0].searchParams.get('audio_url')).toBe('not.is.null');
    expect(urls[0].searchParams.getAll('created_at')).toContain(`gte.${min(6 * 60)}`);
  });

  it('primeira passada: grava o início e só olha pedidos dali em diante', async () => {
    inicio = null;
    await enviarAvisosAtrasados({}, agora);
    expect(inicio).toBe(agora.toISOString());
    expect(urls[0].searchParams.getAll('created_at')).toContain(`gte.${agora.toISOString()}`);
    expect(urls[1].searchParams.getAll('paid_at')).toContain(`gte.${agora.toISOString()}`);
  });

  it('sem conseguir ler o início, não envia nada', async () => {
    inicio = 'erro';
    const r = await enviarAvisosAtrasados({}, agora);
    expect(r.error).toBeTruthy();
    expect(notifyMusicReady).not.toHaveBeenCalled();
    expect(notifyPaymentApproved).not.toHaveBeenCalled();
  });

  it('contains() vira cs. no PostgREST', async () => {
    await cliente.from('orders').select('id').contains('extras->previousPaymentIntentIds', '["TX"]');
    expect(urls[0].searchParams.get('extras->previousPaymentIntentIds')).toBe('cs.["TX"]');
  });
});
