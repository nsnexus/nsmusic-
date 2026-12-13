import { describe, it, expect } from 'vitest';
import { linhasDaLetra, nomeArquivoLetra, gerarLetraPdf } from '@/lib/letraPdf';

describe('linhasDaLetra', () => {
  it('transforma marcadores em seções e mantém os versos', () => {
    const r = linhasDaLetra('[Verso 1]\nMeu lindo, meu amor\nVocê é minha flor\n\n\n[Refrão]\nCanto pra você 🎵');
    expect(r).toEqual([
      { tipo: 'secao', texto: 'Verso 1' },
      { tipo: 'verso', texto: 'Meu lindo, meu amor' },
      { tipo: 'verso', texto: 'Você é minha flor' },
      { tipo: 'vazio', texto: '' },
      { tipo: 'secao', texto: 'Refrão' },
      { tipo: 'verso', texto: 'Canto pra você' },
    ]);
  });

  it('traduz marcadores em inglês', () => {
    const secoes = linhasDaLetra('[Verse 2]\na\n[Chorus]\nb\n[Bridge]\nc\n[Outro]\nd')
      .filter(l => l.tipo === 'secao').map(l => l.texto);
    expect(secoes).toEqual(['Verso 2', 'Refrão', 'Ponte', 'Final']);
  });

  it('não deixa linha vazia no começo nem no fim', () => {
    const r = linhasDaLetra('\n\nOi\n\n');
    expect(r).toEqual([{ tipo: 'verso', texto: 'Oi' }]);
  });
});

describe('nomeArquivoLetra', () => {
  it('usa o nome do homenageado sem acento', () => {
    expect(nomeArquivoLetra('Meu lindo João')).toBe('letra-meu-lindo-joao.pdf');
    expect(nomeArquivoLetra('')).toBe('letra.pdf');
  });
});

describe('gerarLetraPdf', () => {
  it('gera um PDF (letra longa vira mais de uma página)', async () => {
    const letra = Array.from({ length: 12 }, (_, i) => `[Verso ${i + 1}]\nLinha um da estrofe\nLinha dois da estrofe\nLinha três\nLinha quatro`).join('\n\n');
    const blob = await gerarLetraPdf({ letra, honoree: 'Maria' });
    const texto = Buffer.from(await blob.arrayBuffer()).toString('latin1');
    expect(texto.startsWith('%PDF')).toBe(true);
    expect((texto.match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(1);
  });
});
