import { describe, it, expect, vi, afterEach } from 'vitest';
import { createPixCharge, getChargeStatus, consultarPixPorE2e, resolveFallbackEnv } from '@/lib/efi';

function makeDualEnv(overrides = {}) {
  return {
    EFI_CLIENT_ID: 'primary-client-id',
    EFI_CLIENT_SECRET: 'primary-client-secret',
    EFI_PIX_KEY: 'chave-pix-primary',
    EFI_ENV: 'production',
    EFI_PROXY_URL: 'https://primary-proxy.example.fly.dev',
    EFI_PROXY_SECRET: 'primary-proxy-secret',
    EFI_FALLBACK_CLIENT_ID: 'fallback-client-id',
    EFI_FALLBACK_CLIENT_SECRET: 'fallback-client-secret',
    EFI_FALLBACK_PIX_KEY: 'chave-pix-fallback',
    EFI_FALLBACK_ENV: 'production',
    EFI_FALLBACK_PROXY_URL: 'https://fallback-proxy.example.fly.dev',
    EFI_FALLBACK_PROXY_SECRET: 'fallback-proxy-secret',
    ...overrides,
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolveFallbackEnv', () => {
  it('retorna null quando variáveis EFI_FALLBACK_* obrigatórias estão ausentes', () => {
    expect(resolveFallbackEnv({ EFI_CLIENT_ID: 'a' })).toBeNull();
    expect(resolveFallbackEnv({
      EFI_FALLBACK_CLIENT_ID: 'id',
      EFI_FALLBACK_CLIENT_SECRET: 'sec',
    })).toBeNull();
  });

  it('herda EFI_PROXY_URL/SECRET/ENV da principal se os de fallback não forem informados', () => {
    const fb = resolveFallbackEnv({
      EFI_PROXY_URL: 'https://shared-proxy.fly.dev',
      EFI_PROXY_SECRET: 'shared-secret',
      EFI_ENV: 'production',
      EFI_FALLBACK_CLIENT_ID: 'fb-id',
      EFI_FALLBACK_CLIENT_SECRET: 'fb-sec',
      EFI_FALLBACK_PIX_KEY: 'fb-pix',
    });
    expect(fb.EFI_CLIENT_ID).toBe('fb-id');
    expect(fb.EFI_PIX_KEY).toBe('fb-pix');
    expect(fb.EFI_PROXY_URL).toBe('https://shared-proxy.fly.dev');
    expect(fb.EFI_PROXY_SECRET).toBe('shared-secret');
    expect(fb.EFI_ENV).toBe('production');
  });

  it('suporta também o prefixo EFI_CONTA2_* para segunda conta', () => {
    const c2 = resolveFallbackEnv({
      EFI_CONTA2_CLIENT_ID: 'c2-id',
      EFI_CONTA2_CLIENT_SECRET: 'c2-sec',
      EFI_CONTA2_PIX_KEY: 'c2-pix',
      EFI_CONTA2_PROXY_URL: 'https://nsnexus-efi-proxy.fly.dev',
      EFI_CONTA2_PROXY_SECRET: 'c2-proxy-sec',
      EFI_CONTA2_ENV: 'production',
    });
    expect(c2.EFI_CLIENT_ID).toBe('c2-id');
    expect(c2.EFI_CLIENT_SECRET).toBe('c2-sec');
    expect(c2.EFI_PIX_KEY).toBe('c2-pix');
    expect(c2.EFI_PROXY_URL).toBe('https://nsnexus-efi-proxy.fly.dev');
    expect(c2.EFI_PROXY_SECRET).toBe('c2-proxy-sec');
    expect(c2.EFI_ENV).toBe('production');
  });
});

describe('Efí fallback automático e seleção de conta', () => {
  it('createPixCharge usa a conta principal por padrão e retorna efiAccount="primary"', async () => {
    const fetchMock = vi.fn(async (url) => {
      expect(url).toBe('https://primary-proxy.example.fly.dev/relay');
      if (fetchMock.mock.calls.length === 1) {
        return jsonResponse({ access_token: 'tok-primary' });
      }
      return jsonResponse({ txid: 'TXIDPRIMARY1234567890123456', pixCopiaECola: 'pix-primary', status: 'ATIVA' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await createPixCharge({ orderId: 'order-1', amount: 9.99 }, makeDualEnv());
    expect(res).toEqual({
      txid: 'TXIDPRIMARY1234567890123456',
      pixCopiaECola: 'pix-primary',
      status: 'ATIVA',
      efiAccount: 'primary',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('createPixCharge faz fallback automático para EFI_FALLBACK_* quando a principal falha', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      const payload = JSON.parse(init?.body || '{}');
      const targetUrl = String(payload.path || '');
      if (url.startsWith('https://primary-proxy.example.fly.dev')) {
        return jsonResponse({ error: 'primary_down' }, 401);
      }
      if (url.startsWith('https://fallback-proxy.example.fly.dev')) {
        if (targetUrl.includes('/oauth/token')) {
          return jsonResponse({ access_token: 'tok-fallback' });
        }
        return jsonResponse({ txid: 'TXIDFALLBACK234567890123456', pixCopiaECola: 'pix-fallback', status: 'ATIVA' });
      }
      throw new Error(`URL inesperada: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await createPixCharge({ orderId: 'order-2', amount: 9.99 }, makeDualEnv());
    expect(res).toEqual({
      txid: 'TXIDFALLBACK234567890123456',
      pixCopiaECola: 'pix-fallback',
      status: 'ATIVA',
      efiAccount: 'fallback',
    });
  });

  it('createPixCharge respeita efiPrimaryAccount="fallback" e cai para "primary" se a reserva falhar', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      const payload = JSON.parse(init?.body || '{}');
      const targetUrl = String(payload.path || '');
      if (url.startsWith('https://fallback-proxy.example.fly.dev')) {
        return jsonResponse({ error: 'fallback_down' }, 401);
      }
      if (url.startsWith('https://primary-proxy.example.fly.dev')) {
        if (targetUrl.includes('/oauth/token')) {
          return jsonResponse({ access_token: 'tok-primary' });
        }
        return jsonResponse({ txid: 'TXIDPRIMARY1234567890123456', pixCopiaECola: 'pix-primary', status: 'ATIVA' });
      }
      throw new Error(`URL inesperada: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await createPixCharge(
      { orderId: 'order-3', amount: 9.99 },
      makeDualEnv({ efiPrimaryAccount: 'fallback' })
    );
    expect(res.efiAccount).toBe('primary');
    expect(res.pixCopiaECola).toBe('pix-primary');
  });

  it('getChargeStatus procura na conta reserva quando a principal retorna 404', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      const payload = JSON.parse(init?.body || '{}');
      const targetUrl = String(payload.path || '');
      if (targetUrl.includes('/oauth/token')) {
        return jsonResponse({ access_token: 'tok' });
      }
      if (url.startsWith('https://primary-proxy.example.fly.dev')) {
        return jsonResponse({ nome: 'cobranca_nao_encontrada' }, 404);
      }
      if (url.startsWith('https://fallback-proxy.example.fly.dev')) {
        return jsonResponse({ txid: 'TXIDFB123456789012345678901', status: 'CONCLUIDA', valor: { original: '9.99' } });
      }
      throw new Error(`URL inesperada: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const status = await getChargeStatus('TXIDFB123456789012345678901', makeDualEnv());
    expect(status?.status).toBe('CONCLUIDA');
    expect(status?.valor?.original).toBe('9.99');
  });

  it('consultarPixPorE2e procura na conta reserva quando a principal retorna 404', async () => {
    const e2e = 'E00000000202612081200ABCDEFGHIJK';
    const fetchMock = vi.fn(async (url, init) => {
      const payload = JSON.parse(init?.body || '{}');
      const targetUrl = String(payload.path || '');
      if (targetUrl.includes('/oauth/token')) {
        return jsonResponse({ access_token: 'tok' });
      }
      if (url.startsWith('https://primary-proxy.example.fly.dev')) {
        return jsonResponse({}, 404);
      }
      if (url.startsWith('https://fallback-proxy.example.fly.dev')) {
        return jsonResponse({
          endToEndId: e2e,
          txid: 'TXIDFB123456789012345678901',
          valor: '9.99',
          horario: '2026-12-08T12:00:00Z',
          pagador: { nome: 'Cliente Teste' },
          devolucoes: [],
        });
      }
      throw new Error(`URL inesperada: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const pix = await consultarPixPorE2e(e2e, makeDualEnv());
    expect(pix?.txid).toBe('TXIDFB123456789012345678901');
    expect(pix?.valor).toBe(9.99);
    expect(pix?.pagadorNome).toBe('Cliente Teste');
  });
});
