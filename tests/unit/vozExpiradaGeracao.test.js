import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = {};
vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(async (id) => (store[id] ? { id, ...store[id] } : null)),
  updateOrder: vi.fn(async (id, u) => { store[id] = { ...(store[id] || {}), ...u }; }),
  getTask: vi.fn(async () => null),
  saveTask: vi.fn(async () => {}),
  saveSunoTask: vi.fn(async () => true),
}));
let vozDisponivel = false;
vi.mock('@/lib/kieVoiceApi.js', () => ({ checarVozDisponivel: async () => ({ disponivel: vozDisponivel, expirada: !vozDisponivel }) }));

const { maybeAutoRetrySunoFailure, requestSunoGeneration } = await import('@/lib/suno');

// 21/12/2026 (Plínio Sula, pedido bônus): geração com a voz expirada falhou, a "nova tentativa" no
// outro provedor também, e o pedido ficou "Nova versão sendo gerada" para sempre.
describe('voz clonada expirada', () => {
  beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; vozDisponivel = false; });

  it('falha de voz expirada não tenta de novo e destrava o pedido', async () => {
    store.b1 = { productionStatus: 'AUDIO_GERADO', gerandoNovaVersao: true, audioUrl: 'https://r2/v1.mp3' };
    const r = await maybeAutoRetrySunoFailure({ taskId: 't', orderId: 'b1', env: {}, reason: 'kie_status_CALLBACK_553: The voice has expired. Please recreate the voice' });
    expect(r).toEqual({ retried: false, reason: 'voz_expirada' });
    expect(store.b1.productionStatus).toBe('AUDIO_GERADO');
    expect(store.b1.sunoError).toMatch(/voz_expirada/);
  });

  it('voz de mulher em pedido com tag masculina antiga: pede voz feminina', async () => {
    vozDisponivel = true;
    store.b3 = { isCustomVoice: true, customVoiceId: 'v1', generoVoz: 'feminina', lyrics: 'letra' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ code: 200, data: { taskId: 't1' } })));
    const r = await requestSunoGeneration({ orderId: 'b3', prompt: 'letra', tags: 'sertanejo, male lead vocal', useCustomVoice: true }, { KIE_API_KEY: 'k' });
    expect(r.ok).toBe(true);
    const corpo = fetchSpy.mock.calls.map(([, o]) => { try { return JSON.parse(o.body); } catch { return {}; } }).find((b) => b.input?.persona_id);
    expect(corpo.input.vocal_gender).toBe('f');
    fetchSpy.mockRestore();
  });

  it('gerar com a voz expirada responde 409 claro, sem chamar a geração', async () => {
    store.b2 = { isCustomVoice: true, voiceType: 'minha_voz', customVoiceId: 'v1' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const r = await requestSunoGeneration({ orderId: 'b2', prompt: 'letra', tags: 'pop', useCustomVoice: true }, { KIE_API_KEY: 'k' });
    expect(r).toMatchObject({ ok: false, status: 409, vozExpirada: true });
    expect(r.error).toMatch(/expirou/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
