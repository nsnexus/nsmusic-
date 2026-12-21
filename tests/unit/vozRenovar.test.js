import { describe, it, expect, vi, beforeEach } from 'vitest';

let pedido = null;
let disponivel = false;
const criados = [];
vi.mock('@/lib/supabaseDb', () => ({ getOrder: async () => pedido, updateOrder: async () => ({}) }));
vi.mock('@/lib/customerVoices', () => ({ findCustomerVoice: async () => ({ voiceId: 'voz-1', status: 'ativo' }) }));
vi.mock('@/lib/kieVoiceApi', () => ({ checarVozDisponivel: async () => ({ disponivel, expirada: !disponivel }) }));
vi.mock('@/lib/voiceInvites', () => ({
  createVoiceInvite: async (dados) => { criados.push(dados); return { ok: true, invite: { token: 'tok123' } }; },
  getVoiceInvite: async () => null,
}));
vi.mock('@/lib/envValue', () => ({ readEnvValue: () => 'chave' }));

const { POST } = await import('@/app/api/voice/renovar/route');
const chamar = (orderId) => POST(new Request('https://x/api/voice/renovar', { method: 'POST', body: JSON.stringify({ orderId }) }));

beforeEach(() => { criados.length = 0; disponivel = false; pedido = { id: 'bonus1', orderNumber: 'NS-B', customerPhone: '5511999990000', customVoiceAddonPaid: true }; });

describe('renovação da voz pelo cliente', () => {
  it('voz expirada em pedido com a voz paga: link de renovação para ESTE pedido', async () => {
    const r = await chamar('bonus1');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, link: '/voz/gravar/tok123' });
    expect(criados[0]).toMatchObject({ modo: 'renovar', voiceId: 'voz-1', orderId: 'bonus1' });
  });

  it('sem a voz paga no pedido: não renova', async () => {
    pedido = { ...pedido, customVoiceAddonPaid: false };
    expect((await chamar('bonus1')).status).toBe(403);
    expect(criados).toHaveLength(0);
  });

  it('voz ainda ativa: não cria link', async () => {
    disponivel = true;
    expect(await (await chamar('bonus1')).json()).toEqual({ ok: true, ativa: true });
    expect(criados).toHaveLength(0);
  });
});
