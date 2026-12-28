// Link público do presente (/h/<pedido>?v=<versão>) — usado pelo botão de compartilhar do SongCard
// e pelo cartão "Compartilhar presente" da página de entrega.
/**
 * Posição (0, 1...) da música escolhida para a página de presente, na ordem de audioFiles.
 * O link gravado pode não estar mais na lista: o áudio muda de endereço quando é arquivado. Aí vale a
 * posição que foi salva junto; antes caía sempre na versão 1 (28/12/2026).
 */
export function giftTrackIndex(order) {
  const faixas = Array.isArray(order?.audioFiles) ? order.audioFiles.filter(Boolean) : [];
  const porLink = order?.homenagemMusicaUrl ? faixas.indexOf(order.homenagemMusicaUrl) : -1;
  if (porLink >= 0) return porLink;
  const salvo = order?.homenagemTrackIndex;
  return Number.isInteger(salvo) && salvo >= 0 && salvo < faixas.length ? salvo : 0;
}

/** Áudio da versão escolhida: é o que toca também na carta (sem escolha própria) e na retrospectiva. */
export function giftTrackUrl(order) {
  const faixas = Array.isArray(order?.audioFiles) ? order.audioFiles.filter(Boolean) : [];
  return faixas[giftTrackIndex(order)] || order?.audioUrl || '';
}

export function buildGiftUrl(origin, order, targetId) {
  return `${origin}/h/${encodeURIComponent(targetId)}?v=${giftTrackIndex(order) + 1}`;
}

export function buildGiftMessage(order) {
  return `Preparei uma música para ${order?.honoreeName || 'você'}. Ouça aqui:`;
}
