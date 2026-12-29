import { describe, it, expect } from 'vitest';
import { textoParaPdf, nomeArquivoCarta, gerarCartaPdf } from '@/lib/cartaPdf';

describe('cartaPdf', () => {
  it('mantém acentos e remove emoji', () => {
    expect(textoParaPdf('Coração ❤️ de mãe 🎶 — “sempre”…')).toBe('Coração  de mãe  - "sempre"...');
  });
  it('nome do arquivo sem acento', () => {
    expect(nomeArquivoCarta('Júlia Goulart')).toBe('carta-para-julia-goulart.pdf');
    expect(nomeArquivoCarta('')).toBe('carta.pdf');
  });
  it('gera um PDF de verdade, com várias páginas se o texto for longo', async () => {
    const blob = await gerarCartaPdf({ texto: 'Linha de carinho.\n'.repeat(120), honoree: 'Ana', remetente: 'João', url: 'https://nsmusic.ia.br/c/x' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const inicio = new TextDecoder().decode(bytes.slice(0, 5));
    expect(inicio).toBe('%PDF-');
    const conteudo = new TextDecoder('latin1').decode(bytes);
    expect((conteudo.match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(1);
  });
  it('carta do tamanho que a IA escreve (até 1800 letras) cabe em uma página; QR em todas', async () => {
    const paginas = async (n) => {
      const frase = 'Você é a melhor parte dos meus dias e eu queria te dizer isso com calma. ';
      const texto = Array.from({ length: 5 }, () => frase.repeat(30).slice(0, n / 5)).join('\n\n');
      const blob = await gerarCartaPdf({ texto, honoree: 'Ana', remetente: 'João', url: 'https://nsmusic.ia.br/c/x', foto: null });
      const pdf = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
      return { total: (pdf.match(/\/Type \/Page\b/g) || []).length, links: (pdf.match(/nsmusic\.ia\.br\/c\/x/g) || []).length };
    };
    expect((await paginas(1800)).total).toBe(1);
    const longa = await paginas(6000);
    expect(longa.total).toBeGreaterThan(1);
    expect(longa.links).toBe(longa.total * 2); // QR e rótulo em cada página
  });
});
