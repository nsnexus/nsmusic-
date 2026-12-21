import { describe, it, expect } from 'vitest';
import { ehSaudacaoOuMenu, opcaoDoMenu, textoDoMenu } from '@/lib/atendimentoChip';
import { corpoDaMidia } from '@/lib/frotaWhatsapp';

describe('menu de boas-vindas do chip', () => {
  it('reconhece cumprimento e pedido de menu, mas não mensagem com pedido de verdade', () => {
    for (const t of ['oi', 'Oiii', 'Olá!', 'boa noite', 'bom dia 😊', 'menu', 'tudo bem?']) expect(ehSaudacaoOuMenu(t)).toBe(true);
    for (const t of ['oi quero mudar a letra', 'não consigo baixar', 'boa noite, paguei e não liberou']) expect(ehSaudacaoOuMenu(t)).toBe(false);
  });

  it('lê a opção escolhida (1 a 6)', () => {
    expect(opcaoDoMenu('2')).toBe(2);
    expect(opcaoDoMenu(' 6 ')).toBe(6);
    expect(opcaoDoMenu('3️⃣')).toBe(3);
    expect(opcaoDoMenu('opção 4')).toBe(4);
    expect(opcaoDoMenu('7')).toBe(0);
    expect(opcaoDoMenu('2 músicas')).toBe(0);
  });

  it('menu traz o nome, o pedido e as 6 opções', () => {
    const t = textoDoMenu({ customerName: 'Maria Souza', orderNumber: 'NS-AB12', honoreeName: 'Ivone' });
    expect(t).toContain('Oi, Maria!');
    expect(t).toContain('NS-AB12');
    expect(t).toContain('Ivone');
    for (const n of ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣']) expect(t).toContain(n);
  });
});

describe('anexos pelo chip', () => {
  it('áudio vai como áudio tocável; MP3 como documento; vídeo como vídeo', () => {
    expect(corpoDaMidia('5511', { tipo: 'audio', url: 'https://x/a.mp3' })).toMatchObject({ caminho: 'sendWhatsAppAudio', body: { number: '5511', audio: 'https://x/a.mp3' } });
    expect(corpoDaMidia('5511', { tipo: 'documento', url: 'https://x/a.mp3', fileName: 'Ivone-versao-1.mp3' })).toMatchObject({ caminho: 'sendMedia', body: { mediatype: 'document', mimetype: 'audio/mpeg', fileName: 'Ivone-versao-1.mp3' } });
    expect(corpoDaMidia('5511', { tipo: 'video', url: 'https://x/v.mp4' })).toMatchObject({ caminho: 'sendMedia', body: { mediatype: 'video', mimetype: 'video/mp4' } });
  });
});
