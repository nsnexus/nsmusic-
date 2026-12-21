import { describe, it, expect, vi } from 'vitest';
import { GET } from '@/app/whatsapp/route';
import { WHATSAPP_SUPORTE_PADRAO } from '@/lib/configSite';

vi.mock('@/lib/configSite', async () => {
  const actual = await vi.importActual('@/lib/configSite');
  return {
    ...actual,
    lerConfigSite: vi.fn().mockResolvedValue({
      whatsappSuporte: '5594991081351'
    }),
  };
});

describe('Rota dinâmica /whatsapp e /suporte', () => {
  it('botão do site vai primeiro para o chat de suporte (21/12/2026)', async () => {
    const res = await GET(new Request('https://nsmusic.ia.br/whatsapp?t=oi'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://nsmusic.ia.br/suporte');
    const comPedido = await GET(new Request('https://nsmusic.ia.br/whatsapp?pedido=F94uAfFiMsIWqVWKguea'));
    expect(comPedido.headers.get('location')).toBe('https://nsmusic.ia.br/suporte?pedido=F94uAfFiMsIWqVWKguea');
  });

  it('com direto=1 (o chat pediu atendente) e sem chip, vai para o número do painel', async () => {
    const req = new Request('https://nsmusic.ia.br/whatsapp?direto=1');
    const res = await GET(req);

    expect(res.status).toBe(307);
    const location = res.headers.get('location');
    expect(location).toContain('https://wa.me/5594991081351');
  });

  it('anexa o pedido ao texto da mensagem se fornecido', async () => {
    const req = new Request('https://nsmusic.ia.br/whatsapp?pedido=NS-TESTE-123&direto=1');
    const res = await GET(req);

    expect(res.status).toBe(307);
    const location = res.headers.get('location');
    expect(location).toContain('NS-TESTE-123');
  });
});
