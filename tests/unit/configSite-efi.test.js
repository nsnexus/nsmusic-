import { describe, it, expect, vi, afterEach } from 'vitest';
import { lerConfigSite } from '@/lib/configSite';

// 08/12/2026: as variáveis da Conta 2 estavam na Cloudflare, mas o painel dizia "ainda não
// configurada" — o leitor do navegador descartava o campo efiFallbackConfigured.
describe('lerConfigSite no navegador', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('repassa se a Conta 2 da Efí está configurada', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ whatsappSuporte: '5594991081351', efiPrimaryAccount: 'primary', efiFallbackConfigured: true }), { status: 200 })));
    const cfg = await lerConfigSite();
    expect(cfg.efiFallbackConfigured).toBe(true);
  });
});
