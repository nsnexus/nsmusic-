// O que deste pedido, além das músicas, já dá para mandar pelo WhatsApp? (pedidos do dono: vídeo com
// fotos em 24/12/2026; karaokê e playback em 31/12/2026.)
//
// A data sai do NOME do arquivo, porque videoUrl e videoCreatedAt podem ser gravados pelo navegador
// do cliente. Quem confere se o arquivo existe mesmo é linkDoArquivo (arquivosDoPedido.js).

import { buildOrderAudioHistory } from './audioHistory.js';
import { lerArquivo } from './arquivosDoPedido.js';

/** Feito antes da versão atual da música: sairia com o áudio velho. */
function feitoAntesDaMusica(p, em) {
  const versoes = buildOrderAudioHistory(p, []);
  const atual = versoes.find((v) => v.active);
  // 'order_current' não tem data própria (usa a última alteração do pedido): não serve para comparar.
  return versoes.length > 1 && Boolean(atual) && atual.source !== 'order_current' && Date.parse(atual.createdAt) > em;
}

function situacao(p, url, tipo) {
  const arquivo = lerArquivo(url, p?.id, tipo);
  if (!arquivo) return '';
  if (feitoAntesDaMusica(p, arquivo.em)) return 'antigo';
  return arquivo.ext === 'webm' ? 'formato' : 'pronto';
}

const campo = (p, nome) => p?.[nome] ?? p?.extras?.[nome];

/**
 * @returns {''|'pronto'|'antigo'|'formato'} '' = não tem; 'antigo' = feito antes da versão atual da
 * música (sairia com o áudio velho); 'formato' = webm, que o WhatsApp não toca.
 */
export const situacaoDoVideo = (p) => situacao(p, campo(p, 'videoUrl'), 'video');

/** @returns {''|'nao_comprado'|'gerando'|'pronto'|'antigo'|'formato'} '' = comprado e ainda não feito; 'formato' = só na página */
export function situacaoDoKaraoke(p) {
  if (!campo(p, 'hasKaraokeAccess') && !campo(p, 'karaokeAddonPaid')) return 'nao_comprado';
  if (campo(p, 'karaokeStatus') === 'GERANDO') return 'gerando';
  return situacao(p, campo(p, 'karaokeUrl'), 'karaoke') || (campo(p, 'karaokeUrl') ? 'formato' : '');
}

/** @returns {''|'nao_comprado'|'gerando'|'pronto'|'antigo'|'formato'} '' = comprado e ainda não feito */
export function situacaoDoPlayback(p) {
  if (!campo(p, 'hasPlaybackAccess') && !campo(p, 'playbackAddonPaid')) return 'nao_comprado';
  if (campo(p, 'playbackStatus') === 'GERANDO') return 'gerando';
  if (campo(p, 'playbackStatus') !== 'READY' || !campo(p, 'playbackUrl')) return '';
  return situacao(p, campo(p, 'playbackUrl'), 'playback') || 'formato';
}
