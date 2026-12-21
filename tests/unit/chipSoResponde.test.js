import { describe, it, expect, vi, beforeEach } from 'vitest';

let conversa = {};
vi.mock('@/lib/supabase-edge.js', () => ({
  getSupabaseEdge: () => ({
    from: () => ({
      select: () => ({ eq: (_c, chave) => ({ maybeSingle: async () => ({ data: conversa[chave] ? { valor: conversa[chave] } : null }) }) }),
    }),
  }),
}));

const { podeMandarPeloChip, enviarPelaFrota } = await import('@/lib/frotaWhatsapp');

beforeEach(() => { conversa = {}; });

describe('chip nunca puxa conversa (restrição de 21/12/2026)', () => {
  it('cliente que não escreveu para o chip: não manda', async () => {
    expect(await podeMandarPeloChip({}, '5511999990000')).toBe(false);
    const r = await enviarPelaFrota({}, '5511999990000', 'oi', { evoBase: { baseUrl: 'x', token: 'y' } });
    expect(r).toMatchObject({ success: false, soResponde: true, semFrota: true });
  });

  it('o dono pode receber os avisos pelo chip', async () => {
    expect(await podeMandarPeloChip({ ADMIN_WHATSAPP: '5594991064043' }, '+55 94 99106-4043')).toBe(true);
  });
});
