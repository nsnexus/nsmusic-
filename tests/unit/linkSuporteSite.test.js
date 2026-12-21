import { describe, it, expect } from 'vitest';
import { caminhoDoSuporte } from '@/lib/linkSuporteSite.js';
import { linkWhatsapp } from '@/lib/useWhatsappSuporte.js';

describe('botões de WhatsApp do site vão primeiro para o chat de suporte', () => {
  it('leva o pedido (id interno) para o chat', () => {
    expect(caminhoDoSuporte({ pedido: 'F94uAfFiMsIWqVWKguea' })).toBe('/suporte?pedido=F94uAfFiMsIWqVWKguea');
    expect(caminhoDoSuporte({ texto: 'Olá! Não consigo carregar a prévia do pedido #F94uAfFiMsIWqVWKguea (Ana).' })).toBe('/suporte?pedido=F94uAfFiMsIWqVWKguea');
  });
  it('número NS-… não abre pedido (é adivinhável)', () => {
    expect(caminhoDoSuporte({ pedido: 'NS-MXXJIF08-2547-2026' })).toBe('/suporte');
    expect(caminhoDoSuporte({ texto: 'Olá! Preciso de ajuda com o pedido NS-MXXJIF08-2547-2026.' })).toBe('/suporte');
  });
  it('só o próprio chat pede o WhatsApp direto', () => {
    expect(linkWhatsapp('', 'oi')).toBe('/whatsapp?t=oi');
    expect(linkWhatsapp('', 'oi', { direto: true })).toBe('/whatsapp?t=oi&direto=1');
  });
});
