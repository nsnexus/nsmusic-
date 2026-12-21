import { describe, it, expect } from 'vitest';
import { textoPagamentoAprovado, textoDepoisDosAudios, textoAntesDosAudios } from '@/lib/avisosVariados';

describe('aviso de pagamento com as músicas em áudio', () => {
  it('sem lista de links: avisa que os áudios vêm abaixo', () => {
    for (let i = 0; i < 20; i++) {
      const t = textoPagamentoAprovado({ nome: 'Ana', homenageado: 'Ivone', url: 'https://nsmusic.ia.br/entrega?orderId=x', downloads: ['https://d/1', 'https://d/2'], comAudio: true });
      expect(t).toContain('áudio');
      expect(t).not.toContain('https://d/1');
    }
  });

  it('sem áudio continua com os links de download', () => {
    const t = textoPagamentoAprovado({ homenageado: 'Ivone', url: 'https://p', downloads: ['https://d/1'] });
    expect(t).toContain('https://d/1');
  });

  it('depois dos áudios: página do pedido, Instagram e convite para mostrar aos amigos', () => {
    for (let i = 0; i < 20; i++) {
      const t = textoDepoisDosAudios({ url: 'https://nsmusic.ia.br/entrega?orderId=x', homenageado: 'Célia ', temVideo: false });
      expect(t).toContain('https://nsmusic.ia.br/entrega?orderId=x');
      expect(t).toContain('instagram.com/_nsmusic');
      expect(t).toMatch(/nsmusic\.ia\.br(?!\/entrega)/);
    }
    expect(textoAntesDosAudios({ homenageado: 'Célia ' })).toContain('*Célia*');
  });
});
