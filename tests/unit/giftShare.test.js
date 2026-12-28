import { describe, expect, it } from 'vitest';
import { buildGiftUrl, giftTrackIndex } from '../../src/lib/giftShare.js';

const audioFiles = ['https://r2/a.mp3', 'https://r2/b.mp3'];
describe('versão que vai no link e no QR Code', () => {
  it('usa a versão escolhida', () => {
    expect(buildGiftUrl('https://x', { audioFiles, homenagemMusicaUrl: audioFiles[1], homenagemTrackIndex: 1 }, 'p1')).toBe('https://x/h/p1?v=2');
  });
  it('áudio mudou de endereço depois da escolha: vale a posição salva, não a 1', () => {
    expect(giftTrackIndex({ audioFiles, homenagemMusicaUrl: 'https://cdn-antigo/b.mp3', homenagemTrackIndex: 1 })).toBe(1);
  });
  it('sem escolha ou com posição inválida, a primeira', () => {
    expect(giftTrackIndex({ audioFiles })).toBe(0);
    expect(giftTrackIndex({ audioFiles, homenagemTrackIndex: 5 })).toBe(0);
    expect(giftTrackIndex(null)).toBe(0);
  });
});
