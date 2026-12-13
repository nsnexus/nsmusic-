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

describe('prévia do link do suporte (13/12/2026)', () => {
  it('mostra o pedido e o que o suporte resolve', async () => {
    const { buildSuporteMetadata, DESCRICAO_LINK_SUPORTE, idBuscavel } = await import('@/lib/entregaMetadata');
    const m = buildSuporteMetadata({ orderNumber: 'NS-AB12-3456-2026', customerName: 'Maria Souza' }, { NEXT_PUBLIC_SITE_URL: 'https://nsmusic.ia.br' });
    expect(m.title).toBe('💬 Suporte do pedido NS-AB12-3456-2026 · Maria');
    expect(m.openGraph.description).toBe(DESCRICAO_LINK_SUPORTE);
    expect(buildSuporteMetadata(null).title).toBe('💬 Suporte NS Music');
    // número NS-… é adivinhável: não busca o pedido por ele
    expect(idBuscavel('NS-AB12-3456-2026')).toBe('');
    expect(idBuscavel('zvFxWdA5amlEjj3mIkJD')).toBe('zvFxWdA5amlEjj3mIkJD');
    expect(idBuscavel("x'; drop")).toBe('');
  });
});
