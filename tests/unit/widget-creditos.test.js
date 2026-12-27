import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../src/app/api/widget/creditos/route.js';

const chave = 'x'.repeat(40);
const pedir = (token = chave) => GET(new Request('https://nsmusic.ia.br/api/widget/creditos', { headers: { Authorization: `Bearer ${token}` } }));
const kie = (corpo, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(corpo), { status })));

describe('saldo da Kie para o widget', () => {
  beforeEach(() => { process.env.WIDGET_TOKEN = chave; process.env.KIE_API_KEY = 'k'; });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.WIDGET_TOKEN; });

  it('devolve os créditos com a chave certa', async () => {
    kie({ code: 200, data: 49999.8 });
    expect(await (await pedir()).json()).toEqual({ ok: true, creditos: 49999 });
  });

  it('chave errada não consulta a Kie', async () => {
    kie({ code: 200, data: 1 });
    expect((await pedir('errada')).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('falha da Kie nunca vira saldo zero', async () => {
    for (const [corpo, status] of [[{ code: 200, data: null }, 200], [{ code: 401, msg: 'x' }, 200], [{}, 400]]) {
      kie(corpo, status);
      const res = await pedir();
      expect(res.status).toBe(503);
      expect(await res.json()).not.toHaveProperty('creditos');
    }
  });
});
