// Botões "WhatsApp" do site (21/12/2026, decisão do dono): o cliente vai PRIMEIRO para o chat de
// suporte do site (/suporte). Só quando o chat não resolve e o cliente pede atendimento é que ele
// vai para o WhatsApp dos chips (src/lib/suporteChat.js:linkAtendente) — ou para o número do painel
// quando não há chip conectado.

const ID_INTERNO = /^[A-Za-z0-9_-]{12,64}$/;

/**
 * Pedido (id interno) que dá para levar ao chat. Número "NS-…" não entra: é adivinhável, e o /suporte
 * só abre pedido pelo id interno.
 */
export function pedidoParaOSuporte({ pedido = '', texto = '' } = {}) {
  const direto = String(pedido || '').trim();
  if (ID_INTERNO.test(direto) && !/^NS-/i.test(direto)) return direto;
  const doTexto = String(texto || '').match(/#\*?([A-Za-z0-9_-]{12,64})\*?/)?.[1] || '';
  return doTexto && !/^NS-/i.test(doTexto) ? doTexto : '';
}

/** Caminho do chat de suporte, já no pedido quando dá. */
export function caminhoDoSuporte(opcoes = {}) {
  const pedido = pedidoParaOSuporte(opcoes);
  return pedido ? `/suporte?pedido=${encodeURIComponent(pedido)}` : '/suporte';
}
