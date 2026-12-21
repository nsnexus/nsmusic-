import { describe, it, expect, vi, beforeEach } from 'vitest';

const saiu = [];
let midiaFalha = false;
vi.mock('@/lib/frotaWhatsapp.js', () => ({
  carregarFrota: async () => ({ frota: { segredo: 'a'.repeat(32) } }),
  responderMidiaPeloChip: async (_e, _t, m) => { if (midiaFalha) return { success: false, error: 'x' }; saiu.push(`midia:${m.fileName}`); return { success: true }; },
  responderPeloChip: async (_e, _t, texto) => { saiu.push(`texto:${texto}`); return { success: true }; },
  presencaPeloChip: async () => true,
}));

const { enviarEmEtapas, etapasValidas } = await import('@/lib/envioEmEtapas.js');

const etapas = [
  { tipo: 'audio', url: 'https://nsmusic.ia.br/api/audio/proxy?u=1', fileName: 'v1.mp3' },
  { tipo: 'audio', url: 'https://nsmusic.ia.br/api/audio/proxy?u=2', fileName: 'v2.mp3' },
  { tipo: 'texto', texto: 'fechamento' },
];

beforeEach(() => { saiu.length = 0; midiaFalha = false; });

describe('enviarEmEtapas', () => {
  it('manda só UMA música por requisição e passa o resto adiante', async () => {
    const chamadas = [];
    const fetchImpl = async (url, init) => { chamadas.push({ url, corpo: JSON.parse(init.body) }); return { ok: true }; };
    const r = await enviarEmEtapas({}, '5547999999999', etapas, { reserva: 'links', fetchImpl });
    expect(saiu).toEqual(['midia:v1.mp3']);
    expect(r.adiante).toBe(true);
    expect(chamadas[0].url).toContain('/api/whatsapp/frota/continuar/');
    expect(chamadas[0].corpo.etapas.map((e) => e.fileName || e.texto)).toEqual(['v2.mp3', 'fechamento']);
    expect(chamadas[0].corpo.reserva).toBe('links');
  });

  it('se não der para passar adiante, manda tudo aqui mesmo', async () => {
    const r = await enviarEmEtapas({}, '5547999999999', etapas, { fetchImpl: async () => ({ ok: false }) });
    expect(saiu).toEqual(['midia:v1.mp3', 'midia:v2.mp3', 'texto:fechamento']);
    expect(r.enviadas).toBe(2);
  });

  it('música que falha: manda os links uma vez, pula as outras e mantém o texto final', async () => {
    midiaFalha = true;
    await enviarEmEtapas({}, '5547999999999', etapas, { reserva: 'links', fetchImpl: async () => ({ ok: true }) });
    expect(saiu).toEqual(['texto:links', 'texto:fechamento']);
  });
});

describe('etapasValidas', () => {
  it('recusa arquivo de domínio desconhecido e corta o excesso', () => {
    const r = etapasValidas([
      { tipo: 'audio', url: 'https://malicioso.example/x.mp3', fileName: 'x' },
      { tipo: 'audio', url: 'http://nsmusic.ia.br/x.mp3', fileName: 'x' },
      ...etapas,
      { tipo: 'script', texto: 'x' },
    ]);
    expect(r.map((e) => e.fileName || e.texto)).toEqual(['v1.mp3', 'v2.mp3', 'fechamento']);
  });
});
