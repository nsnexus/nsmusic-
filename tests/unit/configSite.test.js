import { describe, it, expect } from 'vitest';
import { normalizarNumeroWhatsapp } from '@/lib/configSite';
import { linkWhatsapp } from '@/lib/useWhatsappSuporte';

// O número de suporte passou a vir do banco, editável pelo painel. Se a normalização deixar passar
// lixo, o botão "Falar no WhatsApp" do site inteiro vira link morto — e ninguém percebe até o
// cliente sumir.
describe('número de WhatsApp do suporte', () => {
  it('aceita os formatos que um humano digita', () => {
    expect(normalizarNumeroWhatsapp('94991064043')).toBe('5594991064043');
    expect(normalizarNumeroWhatsapp('(94) 99106-4043')).toBe('5594991064043');
    expect(normalizarNumeroWhatsapp('+55 94 99106-4043')).toBe('5594991064043');
    expect(normalizarNumeroWhatsapp('5594991064043')).toBe('5594991064043');
    // Número antigo do estúdio, com 8 dígitos depois do DDD.
    expect(normalizarNumeroWhatsapp('9491081351')).toBe('559491081351');
  });

  it('recusa o que não é telefone', () => {
    expect(normalizarNumeroWhatsapp('')).toBe('');
    expect(normalizarNumeroWhatsapp(null)).toBe('');
    expect(normalizarNumeroWhatsapp('abc')).toBe('');
    expect(normalizarNumeroWhatsapp('123')).toBe('');
    expect(normalizarNumeroWhatsapp('9999999999999999')).toBe('');
  });

  // Desde 21/12/2026 os botões passam por /whatsapp, que escolhe o número de atendimento (rodando
  // entre os conectados) e cai no número do painel/padrão se não houver nenhum.
  it('botões do site passam por /whatsapp, com a mensagem escapada', () => {
    expect(linkWhatsapp('', 'oi')).toBe('/whatsapp?t=oi');
    expect(linkWhatsapp('94991064043', 'Olá! Pedido #123')).toBe('/whatsapp?t=Ol%C3%A1!%20Pedido%20%23123');
  });

  it('sem mensagem, devolve só /whatsapp', () => {
    expect(linkWhatsapp('94991064043')).toBe('/whatsapp');
  });
});
