// O Vídeo Homenagem deste pedido já dá para mandar pelo WhatsApp? (pedido do dono, 24/12/2026: quem
// tem as músicas e os vídeos prontos recebe tudo de uma vez.)
//
// A data sai do NOME do arquivo (video_<ms>.mp4, escrito por /api/video/upload), porque videoUrl e
// videoCreatedAt podem ser gravados pelo navegador do cliente.

import { buildOrderAudioHistory } from './audioHistory.js';

/**
 * @returns {''|'pronto'|'antigo'|'formato'} '' = não tem; 'antigo' = feito antes da versão atual da
 * música (sairia com o áudio velho); 'formato' = webm, que o WhatsApp não toca.
 */
export function situacaoDoVideo(p) {
  const url = String(p?.videoUrl || p?.extras?.videoUrl || '').split('?')[0];
  const arquivo = url.match(/\/videos\/([^/]+)\/video_(\d{10,})\.(mp4|webm)$/);
  if (!arquivo || arquivo[1] !== String(p.id)) return '';
  const versoes = buildOrderAudioHistory(p, []);
  const atual = versoes.find((v) => v.active);
  // 'order_current' não tem data própria (usa a última alteração do pedido): não serve para comparar.
  if (versoes.length > 1 && atual && atual.source !== 'order_current' && Date.parse(atual.createdAt) > Number(arquivo[2])) return 'antigo';
  return arquivo[3] === 'mp4' ? 'pronto' : 'formato';
}
