// Vídeo da homenagem montado dentro do chat de suporte (/suporte), no aparelho do cliente.
//
// Pedido do dono do estúdio (05/12/2026): quem trava na página do pedido manda as fotos na conversa
// e o vídeo sai ali mesmo, com um aviso para não sair da tela. É o mesmo caminho da página do
// pedido (entrega/page.jsx:handleCreateVideo): fotos para /api/media/upload, vídeo renderizado no
// navegador por createSlideshowVideo e salvo por /api/video/upload — que é quem confere, no
// servidor, se o pedido tem vídeo liberado.

import { enviarFotosEmSerie, enviarUmaFoto } from './envioFotos.js';

export const FOTOS_MINIMO = 3;
export const FOTOS_MAXIMO = 20;

/** Só imagens; o que passar do máximo fica de fora (a conversa avisa quantas sobraram). */
export function separarFotos(arquivos, jaTenho = 0, maximo = FOTOS_MAXIMO) {
  const imagens = Array.from(arquivos || []).filter((f) => f && String(f.type || '').startsWith('image/'));
  const ignoradas = Array.from(arquivos || []).length - imagens.length;
  const cabem = Math.max(0, maximo - jaTenho);
  return { aceitas: imagens.slice(0, cabem), sobraram: Math.max(0, imagens.length - cabem), ignoradas };
}

/** Progresso único de 0 a 100: envio das fotos vale até 30%, a renderização o resto. */
export function progressoTotal(etapa, valor) {
  if (etapa === 'fotos') return Math.max(1, Math.min(30, Math.round(Number(valor) * 30)));
  if (etapa === 'video') return Math.max(30, Math.min(99, Math.round(30 + Number(valor) * 0.69)));
  return 100;
}

async function atualizarPedido(orderId, campos, fetcher) {
  await fetcher('/api/orders/client-update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId, ...campos }),
  }).catch(() => {});
}

/**
 * Sobe as fotos, renderiza e salva o vídeo. `aoProgresso({ etapa, percent, atual?, total? })`.
 * `deps` existe para os testes (fetch, envio de foto e o gerador).
 * @returns {Promise<{ videoUrl: string, fotosPerdidas: number }>}
 */
export async function gerarVideoNoChat({ orderId, arquivos, audioUrl, aoProgresso = () => {} }, deps = {}) {
  const fetcher = deps.fetch || ((...a) => fetch(...a));
  const enviarFoto = deps.enviarUmaFoto || enviarUmaFoto;
  const criarVideo = deps.createSlideshowVideo || (async (...a) => (await import('./videoGenerator.js')).createSlideshowVideo(...a));

  if (!orderId || !audioUrl) throw new Error('Não achei a música desse pedido. Recarregue a página e tente de novo.');
  const lista = Array.from(arquivos || []);
  if (lista.length < FOTOS_MINIMO) throw new Error(`Preciso de pelo menos ${FOTOS_MINIMO} fotos para montar o vídeo.`);

  aoProgresso({ etapa: 'fotos', percent: 1, atual: 0, total: lista.length });
  const { urls, falhas } = await enviarFotosEmSerie(
    lista,
    (file, indice) => enviarFoto(file, { orderId, indice, folder: 'slideshow' }),
    { aoProgresso: (atual, total) => aoProgresso({ etapa: 'fotos', percent: progressoTotal('fotos', (atual - 1) / total), atual, total }) },
  );
  if (urls.length < FOTOS_MINIMO) {
    throw new Error('Não consegui enviar as fotos. Confira sua internet e tente de novo.');
  }

  try {
    await atualizarPedido(orderId, { slideshowImages: urls, videoStatus: 'GERANDO' }, fetcher);
    const videoUrl = await criarVideo(orderId, urls, audioUrl, {}, (p) => aoProgresso({ etapa: 'video', percent: progressoTotal('video', p) }));
    if (!videoUrl) throw new Error('O vídeo não foi salvo. Tente de novo.');
    aoProgresso({ etapa: 'pronto', percent: 100 });

    // Vídeo salvo: as fotos não servem mais, apaga do R2 (mesma faxina da página do pedido).
    await Promise.all(urls.map((url) => fetcher('/api/media/upload', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }).catch(() => {})));
    await atualizarPedido(orderId, { slideshowImages: [] }, fetcher);
    return { videoUrl, fotosPerdidas: falhas.length };
  } catch (err) {
    await atualizarPedido(orderId, { videoStatus: null }, fetcher);
    throw err;
  }
}
