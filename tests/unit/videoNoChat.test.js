import { describe, it, expect, vi } from 'vitest';
import { separarFotos, progressoTotal, gerarVideoNoChat } from '@/lib/videoNoChat';

// Vídeo feito dentro do chat de suporte: mesmo caminho da página do pedido, no aparelho do cliente.

const foto = (n, type = 'image/jpeg') => ({ name: `f${n}.jpg`, type });

describe('separarFotos', () => {
  it('aceita só imagens e respeita o máximo de 20', () => {
    const r = separarFotos([foto(1), foto(2, 'application/pdf'), foto(3)], 18);
    expect(r.aceitas).toHaveLength(2);
    expect(r.ignoradas).toBe(1);
    expect(r.sobraram).toBe(0);
    const cheio = separarFotos([foto(1), foto(2), foto(3)], 19);
    expect(cheio.aceitas).toHaveLength(1);
    expect(cheio.sobraram).toBe(2);
  });
});

describe('progressoTotal', () => {
  it('fotos vão até 30% e o vídeo de 30% a 99%', () => {
    expect(progressoTotal('fotos', 0)).toBe(1);
    expect(progressoTotal('fotos', 1)).toBe(30);
    expect(progressoTotal('video', 0)).toBe(30);
    expect(progressoTotal('video', 100)).toBe(99);
    expect(progressoTotal('pronto')).toBe(100);
  });
});

function montar({ falharFoto = () => false, falharVideo = false } = {}) {
  const chamadas = [];
  const fetch = vi.fn(async (url, opts) => { chamadas.push({ url, metodo: opts?.method, corpo: opts?.body ? JSON.parse(opts.body) : null }); return { ok: true }; });
  const enviarUmaFoto = vi.fn(async (file, { indice }) => {
    if (falharFoto(indice)) throw new Error('caiu');
    return `https://cdn/slideshow/p/${indice}.jpg`;
  });
  const createSlideshowVideo = vi.fn(async (_id, _urls, _audio, _dados, onProgress) => {
    onProgress?.(50);
    if (falharVideo) throw new Error('Não foi possível salvar o vídeo.');
    return 'https://cdn/videos/p/video.mp4';
  });
  return { chamadas, deps: { fetch, enviarUmaFoto, createSlideshowVideo } };
}

describe('gerarVideoNoChat', () => {
  const base = { orderId: 'pedido1234567', audioUrl: '/api/audio/proxy?orderId=pedido1234567&faixa=1&v=a' };

  it('sobe as fotos, gera com a música escolhida, salva e apaga as fotos', async () => {
    const { chamadas, deps } = montar();
    const progresso = [];
    const r = await gerarVideoNoChat({ ...base, arquivos: [foto(1), foto(2), foto(3)], aoProgresso: (p) => progresso.push(p) }, deps);
    expect(r).toEqual({ videoUrl: 'https://cdn/videos/p/video.mp4', fotosPerdidas: 0 });
    expect(deps.createSlideshowVideo).toHaveBeenCalledWith(base.orderId, ['https://cdn/slideshow/p/0.jpg', 'https://cdn/slideshow/p/1.jpg', 'https://cdn/slideshow/p/2.jpg'], base.audioUrl, {}, expect.any(Function));
    expect(chamadas[0].corpo).toEqual({ orderId: base.orderId, slideshowImages: expect.any(Array), videoStatus: 'GERANDO' });
    expect(chamadas.filter((c) => c.metodo === 'DELETE')).toHaveLength(3);
    expect(chamadas.at(-1).corpo).toEqual({ orderId: base.orderId, slideshowImages: [] });
    expect(progresso.at(-1)).toEqual({ etapa: 'pronto', percent: 100 });
    expect(progresso.some((p) => p.etapa === 'video' && p.percent === 65)).toBe(true);
  });

  it('foto que não sobe fica de fora sem derrubar o vídeo', async () => {
    const { deps } = montar({ falharFoto: (i) => i === 1 });
    const r = await gerarVideoNoChat({ ...base, arquivos: [foto(1), foto(2), foto(3), foto(4)] }, deps);
    expect(r.fotosPerdidas).toBe(1);
    expect(deps.createSlideshowVideo.mock.calls[0][1]).toHaveLength(3);
  });

  it('com menos de 3 fotos enviadas não tenta gerar', async () => {
    const { deps } = montar({ falharFoto: (i) => i > 0 });
    await expect(gerarVideoNoChat({ ...base, arquivos: [foto(1), foto(2), foto(3)] }, deps)).rejects.toThrow(/fotos/);
    expect(deps.createSlideshowVideo).not.toHaveBeenCalled();
  });

  it('erro ao gerar limpa o status do vídeo e não apaga as fotos', async () => {
    const { chamadas, deps } = montar({ falharVideo: true });
    await expect(gerarVideoNoChat({ ...base, arquivos: [foto(1), foto(2), foto(3)] }, deps)).rejects.toThrow('Não foi possível salvar o vídeo.');
    expect(chamadas.at(-1).corpo).toEqual({ orderId: base.orderId, videoStatus: null });
    expect(chamadas.some((c) => c.metodo === 'DELETE')).toBe(false);
  });

  it('exige pedido, música e pelo menos 3 fotos', async () => {
    const { deps } = montar();
    await expect(gerarVideoNoChat({ ...base, audioUrl: '', arquivos: [foto(1), foto(2), foto(3)] }, deps)).rejects.toThrow(/música/);
    await expect(gerarVideoNoChat({ ...base, arquivos: [foto(1)] }, deps)).rejects.toThrow(/3 fotos/);
  });
});
