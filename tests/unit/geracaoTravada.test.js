import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = {};
vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(async (id) => (store[id] ? { id, ...store[id] } : null)),
  updateOrder: vi.fn(async (id, u) => { store[id] = { ...(store[id] || {}), ...u }; }),
  getTask: vi.fn(async () => null),
  saveTask: vi.fn(async () => {}),
}));

const { maybeAutoRetrySunoFailure, encerrarRegeracaoSemSucesso } = await import('@/lib/suno');

// 09/12/2026: nova versão pedida às 00:32 continuava "sendo gerada" às 07:34. A leitura mostra
// AUDIO_GERADO na regeração (gerandoNovaVersao) e a retentativa respondia "já resolvido".
describe('regeração travada', () => {
  beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

  it('limite de retentativas esgotado encerra a regeração e volta para a versão que existia', async () => {
    store.p1 = { productionStatus: 'AUDIO_GERADO', gerandoNovaVersao: true, sunoAutoRetryCount: 3, audioUrl: 'https://r2/a.mp3' };
    const r = await maybeAutoRetrySunoFailure({ taskId: 't', orderId: 'p1', env: {}, reason: 'salpx_sem_resultado_15min' });
    expect(r).toEqual({ retried: false, reason: 'limite_esgotado' });
    expect(store.p1.productionStatus).toBe('AUDIO_GERADO');
    expect(store.p1.sunoError).toMatch(/limite_retry_esgotado/);
  });

  it('pedido que não está gerando continua "já resolvido"', async () => {
    store.p2 = { productionStatus: 'AUDIO_GERADO', audioUrl: 'https://r2/a.mp3' };
    const r = await maybeAutoRetrySunoFailure({ taskId: 't', orderId: 'p2', env: {}, reason: 'x' });
    expect(r.reason).toBe('ja_resolvido');
  });

  it('encerrar não mexe em pedido sem música', async () => {
    store.p3 = { productionStatus: 'GERANDO_AUDIO' };
    expect(await encerrarRegeracaoSemSucesso('p3', {})).toBe(false);
    expect(store.p3.productionStatus).toBe('GERANDO_AUDIO');
  });
});
