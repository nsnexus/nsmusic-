import { describe, it, expect } from 'vitest';
import { ehAgradecimento, ehSoConfirmacao, comandoLiberar } from '@/lib/atendimentoChip.js';

describe('conversa de gente no chip', () => {
  it.each(['Obrigado', 'Só tô agradecendo pela música', 'valeu demais', 'amei a música, ficou linda', 'Deus te abençoe'])('"%s" é agradecimento', (t) => {
    expect(ehAgradecimento(t)).toBe(true);
  });
  it.each(['obrigado, mas não consigo baixar', 'quero mudar a letra', 'cadê meu vídeo?'])('"%s" não é só agradecimento', (t) => {
    expect(ehAgradecimento(t)).toBe(false);
  });
  it.each(['ok', 'blz', '👍', 'kkkk', 'tá bom'])('"%s" é só confirmação', (t) => {
    expect(ehSoConfirmacao(t)).toBe(true);
  });
  it.each(['sim', 'ok mas e o vídeo?', '2'])('"%s" não é só confirmação', (t) => {
    expect(ehSoConfirmacao(t)).toBe(false);
  });
});

describe('comando do dono', () => {
  it('entende "liberar NS-…" e "pode liberar"', () => {
    expect(comandoLiberar('liberar NS-MXXJIF08-2547-2026')).toEqual({ codigo: 'NS-MXXJIF08-2547-2026' });
    expect(comandoLiberar('Pode liberar')).toEqual({ codigo: '' });
    expect(comandoLiberar('caiu sim')).toEqual({ codigo: '' });
  });
  it('não confunde conversa comum com o comando', () => {
    expect(comandoLiberar('oi, tudo bem?')).toBeNull();
    expect(comandoLiberar('vou liberar depois')).toBeNull();
  });
});
