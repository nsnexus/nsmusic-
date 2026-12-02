import { describe, it, expect, vi } from 'vitest';
import { temAcessoVideo, jaTemVideoSalvo } from '@/lib/acessoVideo';

describe('temAcessoVideo', () => {
  it('flags gravadas pelo pagamento liberam', () => {
    expect(temAcessoVideo({ hasVideoAccess: true })).toBe(true);
    expect(temAcessoVideo({ extras: { videoAddonPaid: true } })).toBe(true);
  });
  it('combo pago identificado só pelo SKU libera', () => {
    expect(temAcessoVideo({ paymentStatus: 'PAGAMENTO_APROVADO', paidSku: 'combo' })).toBe(true);
  });
  it('SKU de combo sem pagamento aprovado não libera', () => {
    expect(temAcessoVideo({ paymentStatus: 'AGUARDANDO_PAGAMENTO', paymentIntentSku: 'combo' })).toBe(false);
  });
  it('escolha do navegador não libera', () => {
    expect(temAcessoVideo({ selectedPackage: 'combo', addons: { wantsVideo: true }, includeVideo: true })).toBe(false);
  });
  it('2ª música herda do pedido original', () => {
    expect(temAcessoVideo({ id: 'filho' }, { hasVideoAccess: true })).toBe(true);
  });
});

describe('jaTemVideoSalvo', () => {
  const base = 'https://r2.nsmusic.com.br';
  it('só vale se o arquivo existir em videos/<id>/', async () => {
    const bucket = { head: vi.fn(async (k) => (k === 'videos/p1/video_1.mp4' ? { size: 1 } : null)) };
    expect(await jaTemVideoSalvo({ id: 'p1', videoUrl: `${base}/videos/p1/video_1.mp4` }, bucket, base)).toBe(true);
    expect(await jaTemVideoSalvo({ id: 'p1', videoUrl: `${base}/videos/p1/inventado.mp4` }, bucket, base)).toBe(false);
    expect(await jaTemVideoSalvo({ id: 'p1', videoUrl: `${base}/videos/outro/video_1.mp4` }, bucket, base)).toBe(false);
    expect(await jaTemVideoSalvo({ id: 'p1', videoUrl: 'https://qualquer.site/v.mp4' }, bucket, base)).toBe(false);
  });
});
