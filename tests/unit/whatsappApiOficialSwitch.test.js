import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Interruptor do painel (Automação → Frota): API oficial ligada manda primeiro; desligada sem
// reserva nunca é usada.

const enviarMusicaProntaCloudMock = vi.fn();
let apiOficial = { ativa: false, reserva: true };

vi.mock('@/lib/whatsappCloudApi.js', () => ({
  getCloudApiConfig: () => ({ enabled: true }),
  enviarMusicaProntaCloud: (...a) => enviarMusicaProntaCloudMock(...a),
  enviarPagamentoConfirmadoCloud: vi.fn(),
}));
vi.mock('@/lib/apiOficialConfig.js', () => ({
  lerApiOficial: async () => apiOficial,
}));

const { sendMusicReadyTemplate } = await import('@/lib/whatsapp');

let seq = 0;
const novoTelefone = () => `55119777761${String(seq++).padStart(2, '0')}`;
const envSalvo = {};
function fingirProducao() {
  for (const k of ['NODE_ENV', 'VITEST', 'CI', 'IS_TEST']) {
    envSalvo[k] = process.env[k];
    delete process.env[k];
  }
  process.env.NODE_ENV = 'production';
}
function restaurarAmbiente() {
  for (const k of ['NODE_ENV', 'VITEST', 'CI', 'IS_TEST']) {
    if (envSalvo[k] === undefined) delete process.env[k];
    else process.env[k] = envSalvo[k];
  }
}
const dados = { customerName: 'Ana Paula', honoreeName: 'Léo', deliveryUrl: 'https://nsmusic.ia.br/entrega?orderId=x' };

beforeEach(() => {
  enviarMusicaProntaCloudMock.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  restaurarAmbiente();
  vi.restoreAllMocks();
});

describe('interruptor da API oficial', () => {
  it('ligada: a música pronta sai pela API oficial', async () => {
    apiOficial = { ativa: true, reserva: true };
    fingirProducao();
    enviarMusicaProntaCloudMock.mockResolvedValue({ success: true, provider: 'cloud_api' });
    const r = await sendMusicReadyTemplate(novoTelefone(), dados, {});
    expect(r).toMatchObject({ success: true, provider: 'cloud_api' });
    expect(enviarMusicaProntaCloudMock).toHaveBeenCalledTimes(1);
  });

  it('desligada e sem reserva: a API oficial nunca é usada', async () => {
    apiOficial = { ativa: false, reserva: false };
    fingirProducao();
    enviarMusicaProntaCloudMock.mockResolvedValue({ success: true, provider: 'cloud_api' });
    const r = await sendMusicReadyTemplate(novoTelefone(), dados, {});
    expect(r.success).toBe(false);
    expect(enviarMusicaProntaCloudMock).not.toHaveBeenCalled();
  });

  it('desligada com reserva (padrão): oficial só quando os chips falham', async () => {
    apiOficial = { ativa: false, reserva: true };
    fingirProducao();
    enviarMusicaProntaCloudMock.mockResolvedValue({ success: true, provider: 'cloud_api' });
    const r = await sendMusicReadyTemplate(novoTelefone(), dados, {});
    expect(r.provider).toBe('cloud_api');
  });
});
