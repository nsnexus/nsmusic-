import { beforeEach, describe, expect, it, vi } from 'vitest';

// 28/12/2026: cliente com voz clonada vencida fazendo música nova ficava travado na geração, e depois
// de renovar a voz a música com ela não começava.
const m = vi.hoisted(() => ({ gerar: vi.fn(), updateOrder: vi.fn(), gerarComVozPronta: vi.fn(async (ids) => ids), convite: null }));
vi.mock('@/lib/suno', () => ({ requestSunoGeneration: m.gerar }));
vi.mock('@/lib/supabaseDb', () => ({ updateOrder: m.updateOrder, getOrder: async () => ({ id: 'p1' }) }));
vi.mock('@/lib/blocklist', () => ({ isContactBlocked: async () => ({ blocked: false }) }));
vi.mock('@/app/api/orders/create/route', () => ({ isBlockedByFreeLimit: async () => false }));
vi.mock('@/lib/orderLookup', () => ({ findOrderByIdOrNumber: async () => ({ id: 'p1', paymentStatus: 'AGUARDANDO_PAGAMENTO' }) }));
vi.mock('@/lib/supabase-edge', () => ({ getSupabaseEdge: () => null }));
vi.mock('@/lib/vozProntaGerar', () => ({ gerarComVozPronta: m.gerarComVozPronta }));
vi.mock('@/lib/kieVoiceApi', () => ({ checarVozDisponivel: async () => ({ disponivel: true, expirada: false }) }));
vi.mock('@/lib/envValue', async (o) => ({ ...(await o()), readEnvValue: () => 'chave' }));
vi.mock('@/lib/voiceInvites', () => ({ getVoiceInvite: async () => m.convite, updateVoiceInvite: async () => ({ ok: true, invite: {} }) }));

const { POST: gerarRota } = await import('@/app/api/suno/generate/route');
const { POST: concluir } = await import('@/app/api/voice/invite/[token]/route');
const pedir = (extra = {}) => gerarRota(new Request('https://x/api/suno/generate', { method: 'POST', body: JSON.stringify({ prompt: 'letra', tags: 'sertanejo, brazilian portuguese lyrics', orderId: 'p1', ...extra }) }));

beforeEach(() => { m.gerar.mockReset(); m.updateOrder.mockReset().mockResolvedValue({}); m.gerarComVozPronta.mockClear(); });

describe('voz clonada vencida em música nova', () => {
  it('a música sai com a voz que o cliente escolheu, sem travar', async () => {
    m.gerar.mockResolvedValueOnce({ ok: false, status: 409, vozExpirada: true, error: 'expirou' }).mockResolvedValueOnce({ ok: true, taskId: 't1' });
    const res = await pedir({ vozReserva: 'feminina' });
    expect(res.status).toBe(200);
    expect(m.updateOrder).toHaveBeenCalledWith('p1', { isCustomVoice: false, voiceType: 'feminina' }, expect.anything());
    expect(m.gerar.mock.calls[1][0]).toMatchObject({ useCustomVoice: false, tags: expect.stringMatching(/female lead vocal/) });
  });

  it('no painel, com "usar voz clonada" marcado, continua avisando em vez de trocar a voz', async () => {
    m.gerar.mockResolvedValueOnce({ ok: false, status: 409, vozExpirada: true, error: 'expirou' });
    expect((await pedir({ useCustomVoice: true })).status).toBe(409);
    expect(m.gerar).toHaveBeenCalledTimes(1);
  });

  it('renovou: a voz é ligada ao pedido antes de gerar', async () => {
    m.convite = { active: true, status: 'pendente', modo: 'renovar', voiceId: 'voz-12345678', orderId: 'p1' };
    const res = await concluir(new Request('https://x', { method: 'POST', body: JSON.stringify({ voiceId: 'voz-12345678', generoVoz: 'feminina' }) }), { params: { token: 'tok' } });
    expect(res.status).toBe(200);
    expect(m.updateOrder).toHaveBeenCalledWith('p1', { customVoiceId: 'voz-12345678', isCustomVoice: true, voiceType: 'minha_voz', generoVoz: 'feminina' }, expect.anything());
    expect(m.updateOrder.mock.invocationCallOrder[0]).toBeLessThan(m.gerarComVozPronta.mock.invocationCallOrder[0]);
    expect((await res.json()).geracoesIniciadas).toBe(1);
  });
});
