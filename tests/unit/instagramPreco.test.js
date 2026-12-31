import { describe, it, expect } from 'vitest';
import { blocoPreco, montarPromptSistema, configPadrao, INSTRUCOES_PADRAO } from '@/lib/instagramAutomacao';

const ANTIGA = 'Não informe preço, prazo ou promoção que não esteja escrito aqui — se perguntarem, diga que os valores estão no link da bio.';

describe('preço nas respostas de comentário (13/12/2026)', () => {
  it('o bloco de preço traz o valor do catálogo e proíbe "ver valores no link"', () => {
    const b = blocoPreco();
    expect(b).toContain('R$ 9,99');
    expect(b).toContain('R$ 16,90');
    expect(b).toMatch(/Nunca diga para "ver os valores no link"/);
  });

  it('orienta quem viu preço maior: outra plataforma, sem negar os pacotes do nosso site', () => {
    const b = blocoPreco();
    expect(b).toContain('foi em outra plataforma');
    expect(b).toContain('A nossa é a nsmusic.ia.br');
    expect(b).toContain('R$ 39,90');
    expect(b).toMatch(/NÃO diga que era outra plataforma/);
  });

  it('o prompt tira a frase antiga das instruções salvas e inclui a regra fixa', () => {
    const config = { ...configPadrao(), instrucoes: `A NS Music faz músicas.\n${ANTIGA}` };
    const prompt = montarPromptSistema(config);
    expect(prompt).not.toContain('diga que os valores estão no link da bio');
    expect(prompt).toContain('PREÇO — regra fixa');
    expect(prompt).toContain('A NS Music faz músicas.');
  });

  it('as instruções padrão não mandam mais esconder o preço', () => {
    expect(INSTRUCOES_PADRAO).not.toContain('valores estão no link');
  });
});
