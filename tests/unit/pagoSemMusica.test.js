import { describe, it, expect, vi, beforeEach } from 'vitest';

const updateOrder = vi.fn(async () => ({}));
vi.mock('@/lib/supabaseDb', () => ({ updateOrder: (...a) => updateOrder(...a) }));
vi.mock('@/lib/supabaseSync', () => ({ mapSupabaseOrderToFirestore: (r) => r }));
vi.mock('@/lib/ownerPhone', () => ({ numeroDoDono: () => '5500000000000' }));

const { precisaGerar, gerarPagosSemMusica, MAX_TENTATIVAS } = await import('@/lib/pagoSemMusica');

const AGORA = Date.parse('2026-11-30T23:30:00.000Z');
const base = (extra = {}) => ({
  id: 'p1', orderNumber: 'NS-TESTE', paymentStatus: 'PAGAMENTO_APROVADO', paidAt: '2026-11-30T22:33:57.000Z',
  productionStatus: 'LETRA_GERADA', lyrics: '[Verse] letra', sunoTaskId: null, audioUrl: null, audioFiles: [], ...extra,
});

describe('precisaGerar', () => {
  it('pago, com letra, sem áudio e sem tarefa: gera', () => expect(precisaGerar(base(), AGORA)).toBe(true));
  it('não pago: não gera', () => expect(precisaGerar(base({ paymentStatus: 'AGUARDANDO_PAGAMENTO' }), AGORA)).toBe(false));
  it('já tem áudio ou tarefa: não gera', () => {
    expect(precisaGerar(base({ audioUrl: 'https://x/1.mp3' }), AGORA)).toBe(false);
    expect(precisaGerar(base({ sunoTaskId: 'kie_1' }), AGORA)).toBe(false);
  });
  it('voz clonada espera a gravação', () => expect(precisaGerar(base({ voiceType: 'minha_voz' }), AGORA)).toBe(false));
  it('respeita 10 min entre tentativas e o máximo', () => {
    expect(precisaGerar(base({ autoGeracaoTentativas: 1, autoGeracaoEm: new Date(AGORA - 5 * 60000).toISOString() }), AGORA)).toBe(false);
    expect(precisaGerar(base({ autoGeracaoTentativas: 1, autoGeracaoEm: new Date(AGORA - 11 * 60000).toISOString() }), AGORA)).toBe(true);
    expect(precisaGerar(base({ autoGeracaoTentativas: MAX_TENTATIVAS }), AGORA)).toBe(false);
  });
  it('pago há mais de 48 h: deixa para o dono', () => expect(precisaGerar(base({ paidAt: '2026-11-27T10:00:00.000Z' }), AGORA)).toBe(false));
});

describe('gerarPagosSemMusica', () => {
  let linhas;
  const supabase = {
    from: () => {
      const q = {};
      for (const m of ['select', 'is', 'in', 'gte', 'order']) q[m] = () => q;
      q.limit = async () => ({ data: linhas, error: null });
      return q;
    },
  };
  beforeEach(() => { updateOrder.mockClear(); vi.useFakeTimers(); vi.setSystemTime(AGORA); });

  it('marca a tentativa antes e pede a geração', async () => {
    linhas = [base()];
    const regerar = vi.fn(async () => ({ ok: true }));
    const r = await gerarPagosSemMusica({}, supabase, { regerar, avisar: vi.fn() });
    expect(r.gerados).toBe(1);
    expect(updateOrder).toHaveBeenCalledWith('p1', expect.objectContaining({ autoGeracaoTentativas: 1 }), {});
    expect(regerar).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('na última tentativa que falha, avisa o dono', async () => {
    linhas = [base({ autoGeracaoTentativas: MAX_TENTATIVAS - 1, autoGeracaoEm: '2026-11-30T23:00:00.000Z' })];
    const avisar = vi.fn(async () => ({}));
    const r = await gerarPagosSemMusica({}, supabase, { regerar: async () => ({ ok: false }), avisar });
    expect(r.falharam).toBe(1);
    expect(avisar).toHaveBeenCalledTimes(1);
    expect(avisar.mock.calls[0][0]).toContain('NS-TESTE');
    vi.useRealTimers();
  });
});
