import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const updates = vi.fn(async () => {});
vi.mock('@/lib/supabaseDb.js', async (original) => ({ ...(await original()), getOrder: async () => ({ id: 'ord1' }), updateOrder: (...a) => updates(...a) }));
vi.mock('@/lib/supabaseDb', async (original) => ({ ...(await original()), getOrder: async () => ({ id: 'ord1' }), updateOrder: (...a) => updates(...a) }));
const { requestSunoGeneration } = await import('@/lib/suno.js');

const env = { KIE_API_KEY: 'k', SALPX_API_KEY: 's', UNIFICALLY_API_KEY: 'u' };
const resposta = (corpo, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
let chamadas;
const provedor = (url) => (/salpx/.test(url) ? 'salpx' : /unifically/.test(url) ? 'unifically' : 'kie');

function simular(respostas) {
  chamadas = [];
  vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
    const p = provedor(String(url));
    chamadas.push({ p, corpo: opts?.body ? JSON.parse(opts.body) : null });
    return respostas[p](chamadas.filter((c) => c.p === p).length);
  }));
}
const semCredito = {
  kie: () => resposta({ code: 429, msg: 'insufficient credits' }),
  salpx: () => resposta({ code: 'error', message: 'insufficient quota' }, 402),
};
const gerar = (extra = {}) => requestSunoGeneration({ orderId: 'ord1', prompt: 'letra', tags: 'pop', preferredProvider: 'kie', ...extra }, env);

describe('fila de reservas da geração (26/12/2026)', () => {
  beforeEach(() => updates.mockClear());
  afterEach(() => vi.unstubAllGlobals());

  it('Kie sem crédito: vai direto para a Unifically, sem passar pela Salpx', async () => {
    simular({ ...semCredito, unifically: () => resposta({ code: 200, success: true, data: { task_id: 'tu', status: 'processing' } }) });
    await gerar();
    expect([...new Set(chamadas.map((c) => c.p))]).toEqual(['kie', 'unifically']);
  });

  it('as duas falham: o painel recebe os dois motivos', async () => {
    simular({ ...semCredito, unifically: () => resposta({ message: 'insufficient balance' }, 402) });
    const r = await gerar();
    expect(r.ok).toBe(false);
    const ultimo = updates.mock.calls.map((c) => c[1]?.sunoError).filter(Boolean).at(-1);
    expect(ultimo).toMatch(/^kie_429 \| unifically_402/);
  });

  it('modelo recusado pela Unifically: tenta de novo com o atual', async () => {
    simular({ ...semCredito, unifically: (n) => (n === 1 ? resposta({ message: 'unknown model' }, 400) : resposta({ code: 200, data: { task_id: 'tu' } })) });
    await gerar();
    expect(chamadas.filter((c) => c.p === 'unifically').map((c) => c.corpo.input.mv)).toEqual(['chirp-crow', 'chirp-hawk']);
  });
});
