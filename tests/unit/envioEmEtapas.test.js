import { describe, it, expect, vi, beforeEach } from 'vitest';

const saiu = [];
let midiaFalha = false;
let aguardarPrimeira = null;
vi.mock('@/lib/frotaWhatsapp.js', () => ({
  carregarFrota: async () => ({ frota: { segredo: 'a'.repeat(32) } }),
  responderMidiaPeloChip: async (_e, _t, m) => { if (midiaFalha) return { success: false, error: 'x' }; if (aguardarPrimeira && m.fileName === 'v1.mp3') await aguardarPrimeira; saiu.push(`midia:${m.fileName}`); return { success: true }; },
  responderPeloChip: async (_e, _t, texto) => { saiu.push(`texto:${texto}`); return { success: true }; },
  presencaPeloChip: async () => true,
}));

const { enviarEmEtapas, etapasValidas } = await import('@/lib/envioEmEtapas.js');

const etapas = [
  { tipo: 'audio', url: 'https://nsmusic.ia.br/api/audio/proxy?u=1', fileName: 'v1.mp3' },
  { tipo: 'audio', url: 'https://nsmusic.ia.br/api/audio/proxy?u=2', fileName: 'v2.mp3' },
  { tipo: 'texto', texto: 'fechamento' },
];

beforeEach(() => { saiu.length = 0; midiaFalha = false; aguardarPrimeira = null; });

describe('enviarEmEtapas', () => {
  it('com 2 músicas, passa o envio inteiro para uma requisição nova', async () => {
    const chamadas = [];
    const fetchImpl = async (url, init) => { chamadas.push({ url, corpo: JSON.parse(init.body) }); return { ok: true }; };
    const r = await enviarEmEtapas({}, '5547999999999', etapas, { reserva: 'links', fetchImpl });
    expect(saiu).toEqual([]);
    expect(r.adiante).toBe(true);
    expect(chamadas[0].url).toContain('/api/whatsapp/frota/continuar/');
    expect(chamadas[0].corpo.etapas.map((e) => e.fileName || e.texto)).toEqual(['v1.mp3', 'v2.mp3', 'fechamento']);
    expect(chamadas[0].corpo.reserva).toBe('links');
  });

  it('na requisição nova, pede a segunda música sem esperar a primeira terminar', async () => {
    let soltar;
    aguardarPrimeira = new Promise((ok) => { soltar = ok; });
    const envio = enviarEmEtapas({}, '5547999999999', etapas, { direto: true });
    await vi.waitFor(() => expect(saiu).toEqual(['midia:v2.mp3']), { timeout: 3000 });
    soltar();
    const r = await envio;
    expect(saiu).toEqual(['midia:v2.mp3', 'midia:v1.mp3', 'texto:fechamento']);
    expect(r.enviadas).toBe(2);
  });

  it('se não der para passar adiante, manda tudo aqui mesmo', async () => {
    const r = await enviarEmEtapas({}, '5547999999999', etapas, { fetchImpl: async () => ({ ok: false }) });
    expect(saiu).toEqual(['midia:v1.mp3', 'midia:v2.mp3', 'texto:fechamento']);
    expect(r.enviadas).toBe(2);
  });

  it('música que falha: manda os links uma vez e mantém o texto final', async () => {
    midiaFalha = true;
    await enviarEmEtapas({}, '5547999999999', etapas, { reserva: 'links', direto: true });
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
