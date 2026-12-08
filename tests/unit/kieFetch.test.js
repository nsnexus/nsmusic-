import { describe, it, expect, vi } from 'vitest';
import { fetchKie } from '@/lib/kieFetch';

// 08/12/2026: kie.ai fora do DNS; a Kie divulgou https://kieai.erweima.ai como endereço reserva.
describe('fetchKie', () => {
  const url = 'https://api.kie.ai/api/v1/generate';

  it('usa o endereço normal quando responde', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    await fetchKie(url, {}, f);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe(url);
  });

  it('domínio que não resolve → repete no reserva', async () => {
    const f = vi.fn()
      .mockRejectedValueOnce(new TypeError('getaddrinfo ENOTFOUND api.kie.ai'))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const r = await fetchKie(url, { method: 'POST' }, f);
    expect(r.status).toBe(200);
    expect(f.mock.calls[1][0]).toBe('https://kieai.erweima.ai/api/v1/generate');
    expect(f.mock.calls[1][1]).toEqual({ method: 'POST' });
  });

  it('530 da Cloudflare → reserva', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 530 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    expect((await fetchKie(url, {}, f)).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('timeout não troca de endereço', async () => {
    const erro = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    const f = vi.fn().mockRejectedValueOnce(erro);
    await expect(fetchKie(url, {}, f)).rejects.toThrow('timeout');
    expect(f).toHaveBeenCalledTimes(1);
  });
});
