import { describe, it, expect, vi, afterEach } from 'vitest';
import { podeGerarComVoz, gerarComVozPronta } from '@/lib/vozProntaGerar';
import { mensagemDeVozExpirada, checarVozDisponivel } from '@/lib/kieVoiceApi';
import { investigarVoz } from '@/lib/kieVoiceDiagnostico';

const VOZ = 'd0c6483616f87f9e166c598883547d9c';
const EXPIRADA = { code: 200, data: { taskId: VOZ, voiceId: VOZ, status: 'success', errorCode: 400, errorMessage: 'The voice has expired. Please recreate the voice or switch to a new voice' } };
const pago = { id: 'p1', customVoiceId: VOZ, isCustomVoice: true, paymentStatus: 'PAGAMENTO_APROVADO', lyrics: 'letra', sunoPrompt: 'forró, male vocal' };

describe('voz expirada na Kie (10/12/2026)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reconhece a mensagem de voz expirada do record-info', () => {
    expect(mensagemDeVozExpirada(EXPIRADA)).toMatch(/expired/);
    expect(mensagemDeVozExpirada({ data: { status: 'success', errorMessage: '' } })).toBeNull();
  });

  it('o diagnóstico marca expirada e não oferece troca de ID', async () => {
    const r = await investigarVoz(VOZ, {
      consultar: async (c) => (c.startsWith('voice/') ? EXPIRADA : { data: { state: 'success', resultJson: null } }),
      checarVoz: vi.fn(),
    });
    expect(r.expirada).toMatch(/expired/);
    expect(r.idCorreto).toBeNull();
  });

  it('checarVozDisponivel: indisponível + expirada', async () => {
    const fetchFalso = vi.fn(async (url) => ({
      ok: true, status: 200,
      json: async () => (String(url).includes('record-info') ? EXPIRADA : { code: 200, data: { isAvailable: false } }),
    }));
    vi.stubGlobal('fetch', fetchFalso);
    expect(await checarVozDisponivel(VOZ, 'k')).toEqual({ disponivel: false, expirada: true });
  });

  it('checarVozDisponivel: 422 logo após criar não é "indisponível"', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => ({
      ok: true, status: 200,
      json: async () => (String(url).includes('record-info') ? { code: 200, data: { status: 'success' } } : { code: 422, msg: 'suno_user_id is missing' }),
    })));
    expect(await checarVozDisponivel(VOZ, 'k')).toEqual({ disponivel: null, expirada: false });
  });
});

describe('gerar com a voz pronta', () => {
  it('só pedido pago, com letra, com esta voz e sem geração em andamento', () => {
    expect(podeGerarComVoz(pago, VOZ)).toBe(true);
    expect(podeGerarComVoz({ ...pago, paymentStatus: 'AGUARDANDO_PAGAMENTO' }, VOZ)).toBe(false);
    expect(podeGerarComVoz({ ...pago, lyrics: '' }, VOZ)).toBe(false);
    expect(podeGerarComVoz({ ...pago, customVoiceId: 'outra' }, VOZ)).toBe(false);
    expect(podeGerarComVoz({ ...pago, productionStatus: 'GERANDO_AUDIO' }, VOZ)).toBe(false);
    expect(podeGerarComVoz({ ...pago, isCustomVoice: false }, VOZ)).toBe(false);
  });

  it('gera com a letra e as tags salvas e a voz clonada', async () => {
    const requestSunoGeneration = vi.fn(async () => ({ ok: true }));
    const getOrder = vi.fn(async (id) => (id === 'p1' ? pago : null));
    const r = await gerarComVozPronta(['p1', 'p1', 'x'], VOZ, {}, { getOrder, requestSunoGeneration });
    expect(r).toEqual(['p1']);
    expect(requestSunoGeneration).toHaveBeenCalledWith({ orderId: 'p1', prompt: 'letra', tags: 'forró, male vocal', useCustomVoice: true }, {});
  });
});
