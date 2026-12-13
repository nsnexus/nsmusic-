import { describe, it, expect } from 'vitest';
import { buildEntregaMetadata, AVISO_LINK_DO_PEDIDO } from '@/lib/entregaMetadata';

describe('prévia do link do pedido (13/12/2026)', () => {
  it('mostra o número do pedido, o primeiro nome do cliente e o aviso de não compartilhar', () => {
    const m = buildEntregaMetadata({ orderNumber: 'NS-MX8RP1JB-5830-2026', customerName: 'Dalila Moreira' }, { NEXT_PUBLIC_SITE_URL: 'https://nsmusic.ia.br' });
    expect(m.title).toBe('🎵 Pedido NS-MX8RP1JB-5830-2026 · Dalila');
    expect(m.openGraph.title).toBe(m.title);
    expect(m.openGraph.description).toBe(AVISO_LINK_DO_PEDIDO);
    expect(AVISO_LINK_DO_PEDIDO).toMatch(/Não mande este link para o homenageado/);
    expect(m.openGraph.images[0].url).toBe('https://nsmusic.ia.br/logo.png');
    expect(m.robots).toEqual({ index: false, follow: false });
  });

  it('sem pedido encontrado: título genérico, aviso mantido', () => {
    const m = buildEntregaMetadata(null, {});
    expect(m.title).toBe('🎵 Seu pedido NS Music');
    expect(m.description).toBe(AVISO_LINK_DO_PEDIDO);
  });
});
