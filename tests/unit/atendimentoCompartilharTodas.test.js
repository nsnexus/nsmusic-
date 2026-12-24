import { describe, it, expect, vi } from 'vitest';
import { compartilharFaixas, faixasJaBaixadas } from '@/lib/atendimentoCliente';

const faixa = (n) => ({ orderId: 'pedido1', faixa: n, versao: 'v1', nomeArquivo: `Musica-Versao-${n + 1}.mp3` });
const fetcherOk = vi.fn(async () => ({ ok: true, blob: async () => new Blob([new Uint8Array(2000)], { type: 'audio/mpeg' }) }));

describe('compartilharFaixas', () => {
  it('baixa as duas e abre o compartilhar com os dois MP3 juntos', async () => {
    const share = vi.fn(async () => {});
    const nav = { share, canShare: () => true };
    const r = await compartilharFaixas([faixa(0), faixa(1)], { nav, fetcher: fetcherOk });
    expect(r).toBe('enviado');
    expect(share).toHaveBeenCalledTimes(1);
    const { files } = share.mock.calls[0][0];
    expect(files.map((f) => f.name)).toEqual(['Musica-Versao-1.mp3', 'Musica-Versao-2.mp3']);
    expect(faixasJaBaixadas([faixa(0), faixa(1)])).toBe(true);
  });

  it('manda principal e bônus num envio só, com 4 arquivos de nomes diferentes', async () => {
    const { faixasDoPedido } = await import('@/lib/atendimentoApp');
    const audioFiles = ['https://x/a.mp3', 'https://x/b.mp3'];
    const principal = faixasDoPedido({ id: 'p1', honoreeName: 'Bia', audioFiles });
    const bonus = faixasDoPedido({ id: 'b1', honoreeName: 'Bia', audioFiles }, { bonus: true });
    const share = vi.fn(async () => {});
    const r = await compartilharFaixas([...principal, ...bonus], { nav: { share, canShare: () => true }, fetcher: fetcherOk });
    expect(r).toBe('enviado');
    expect(share).toHaveBeenCalledTimes(1);
    const nomes = share.mock.calls[0][0].files.map((f) => f.name);
    expect(nomes).toHaveLength(4);
    expect(new Set(nomes).size).toBe(4);
  });

  it('pede um toque novo quando o Android recusa por demora', async () => {
    const nav = { share: vi.fn(async () => { const e = new Error('x'); e.name = 'NotAllowedError'; throw e; }), canShare: () => true };
    expect(await compartilharFaixas([faixa(0), faixa(1)], { nav, fetcher: fetcherOk })).toBe('toque_de_novo');
  });

  it('avisa quando o navegador não compartilha arquivos', async () => {
    expect(await compartilharFaixas([faixa(0), faixa(1)], { nav: {}, fetcher: fetcherOk })).toBe('sem_suporte');
  });
});

describe('mensagem de agradecimento junto com as músicas', () => {
  it('vai como texto do compartilhar, com o Instagram', async () => {
    const { mensagemDeAgradecimento } = await import('@/lib/atendimentoCliente');
    const msg = mensagemDeAgradecimento({ cliente: 'Maria Souza', homenageado: 'Talita' });
    expect(msg).toContain('Oi, Maria!');
    expect(msg).toContain('para Talita');
    expect(msg).toContain('instagram.com/_nsmusic');
    const share = vi.fn(async () => {});
    const nav = { share, canShare: () => true };
    await compartilharFaixas([faixa(0), faixa(1)], { texto: msg, nav, fetcher: fetcherOk });
    expect(share.mock.calls[0][0].text).toBe(msg);
  });
  it('se o celular não aceita arquivo + texto, manda só as músicas', async () => {
    const share = vi.fn(async () => {});
    const nav = { share, canShare: (d) => !d.text };
    expect(await compartilharFaixas([faixa(0), faixa(1)], { texto: 'oi', nav, fetcher: fetcherOk })).toBe('enviado');
    expect(share.mock.calls[0][0].text).toBeUndefined();
  });
});

describe('mensagem com as músicas para o "Mandar direto pro cliente"', () => {
  it('leva agradecimento, links das versões, página e Instagram', async () => {
    const { mensagemComMusicas } = await import('@/lib/atendimentoCliente');
    const msg = mensagemComMusicas({ cliente: 'Ana Paula', homenageado: 'Bia', links: ['https://x/1', 'https://x/2'], pagina: 'https://x/p' });
    expect(msg).toContain('Oi, Ana!');
    expect(msg).toContain('para Bia');
    expect(msg).toContain('🎵 Versão 1: https://x/1');
    expect(msg).toContain('🎵 Versão 2: https://x/2');
    expect(msg).toContain('https://x/p');
    expect(msg).toContain('instagram.com/_nsmusic');
  });
});
