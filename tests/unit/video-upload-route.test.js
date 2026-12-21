import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(),
  updateOrder: vi.fn(),
}));

let mockPutCalled = false;
vi.mock('@cloudflare/next-on-pages', () => ({
  getRequestContext: () => ({
    env: {
      R2_PUBLIC_URL: 'https://media.nsnexus.com.br',
      VPS_VIDEO_SECRET: 'vps-test-secret',
      nsmusic_media: {
        put: async () => {
          mockPutCalled = true;
          return {};
        }
      }
    }
  })
}));

import { POST } from '@/app/api/video/upload/route';
import { getOrder, updateOrder } from '@/lib/supabaseDb';

function createRequest(orderId, ext = 'mp4', kind = '', headers = {}) {
  const blob = new Blob(['video payload bytes'], { type: 'video/mp4' });
  const kindQuery = kind ? `&kind=${kind}` : '';
  return new Request(`https://nsmusic.com.br/api/video/upload?orderId=${orderId}&ext=${ext}${kindQuery}`, {
    method: 'POST',
    headers: { 'Content-Type': 'video/mp4', ...headers },
    body: blob,
  });
}

describe('POST /api/video/upload (S08)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPutCalled = false;
  });

  it('retorna 404 para pedido inexistente', async () => {
    getOrder.mockResolvedValue(null);
    const res = await POST(createRequest('ord-inexistente'));
    expect(res.status).toBe(404);
  });

  it('BLOQUEIA com 403 pedido que não pagou pelo recurso de vídeo', async () => {
    getOrder.mockResolvedValue({
      id: 'ord-sem-video',
      paymentStatus: 'PAGAMENTO_APROVADO',
      hasVideoAccess: false,
      videoAddonPaid: false,
      package: 'audio_only',
    });

    const res = await POST(createRequest('ord-sem-video'));
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain('não está liberado');
    expect(mockPutCalled).toBe(false);
  });

  it('permite upload para pedido com hasVideoAccess e gera URL com timestamp versionado', async () => {
    getOrder.mockResolvedValue({
      id: 'ord-com-video',
      hasVideoAccess: true,
      package: 'combo',
    });
    updateOrder.mockResolvedValue({ success: true });

    const res = await POST(createRequest('ord-com-video'));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.url).toMatch(/^https:\/\/media\.nsnexus\.com\.br\/videos\/ord-com-video\/video_\d+\.mp4$/);
    expect(mockPutCalled).toBe(true);
    expect(updateOrder).toHaveBeenCalledWith('ord-com-video', expect.objectContaining({
      videoStatus: 'CONCLUIDO'
    }), expect.any(Object));
  });

  it('permite upload de video/webm com parâmetros de codec (mobile Chrome / Android)', async () => {
    getOrder.mockResolvedValue({
      id: 'ord-webm',
      hasVideoAccess: true,
      package: 'combo',
    });
    updateOrder.mockResolvedValue({ success: true });

    const blob = new Blob(['video webm bytes'], { type: 'video/webm' });
    const req = new Request('https://nsmusic.com.br/api/video/upload?orderId=ord-webm&ext=webm', {
      method: 'POST',
      headers: { 'Content-Type': 'video/webm;codecs=vp8,opus' },
      body: blob,
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.url).toMatch(/^https:\/\/media\.nsnexus\.com\.br\/videos\/ord-webm\/video_\d+\.webm$/);
    expect(mockPutCalled).toBe(true);
  });

  it('rejeita kind inválido com 400', async () => {
    const res = await POST(createRequest('ord-qualquer', 'mp4', 'invalido'));
    expect(res.status).toBe(400);
    expect(mockPutCalled).toBe(false);
  });

  it('permite upload de karaokê quando pedido tem hasKaraokeAccess sem sobrescrever videoUrl', async () => {
    getOrder.mockResolvedValue({
      id: 'ord-karaoke',
      hasVideoAccess: false,
      hasKaraokeAccess: true,
    });
    updateOrder.mockResolvedValue({ success: true });

    const res = await POST(createRequest('ord-karaoke', 'mp4', 'karaoke'));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.url).toMatch(/^https:\/\/media\.nsnexus\.com\.br\/videos\/ord-karaoke\/karaoke_\d+\.mp4$/);
    expect(mockPutCalled).toBe(true);
    expect(updateOrder).toHaveBeenCalledWith('ord-karaoke', expect.objectContaining({
      karaokeUrl: data.url,
      karaokeStatus: 'CONCLUIDO',
      karaokeProgress: 100,
    }), expect.any(Object));
    expect(updateOrder.mock.calls[0][1]).not.toHaveProperty('videoUrl');
    expect(updateOrder.mock.calls[0][1]).not.toHaveProperty('videoStatus');
  });

  it('bloqueia karaokê sem acesso e sem token VPS, mas libera prévia com Bearer VPS_VIDEO_SECRET', async () => {
    getOrder.mockResolvedValue({
      id: 'ord-123',
      hasVideoAccess: false,
      hasKaraokeAccess: false,
    });
    updateOrder.mockResolvedValue({ success: true });

    const resKaraoke403 = await POST(createRequest('ord-123', 'mp4', 'karaoke'));
    expect(resKaraoke403.status).toBe(403);

    const resPreview403 = await POST(createRequest('ord-123', 'mp4', 'preview'));
    expect(resPreview403.status).toBe(403);
    expect(mockPutCalled).toBe(false);

    const resPreview200 = await POST(createRequest('ord-123', 'mp4', 'preview', {
      Authorization: 'Bearer vps-test-secret',
    }));
    expect(resPreview200.status).toBe(200);
    const data = await resPreview200.json();
    expect(data.url).toMatch(/^https:\/\/media\.nsnexus\.com\.br\/videos\/ord-123\/preview_\d+\.mp4$/);
    expect(updateOrder).not.toHaveBeenCalled();
  });
});
