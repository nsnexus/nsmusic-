// Escolhe QUAL pop-up de produto parceiro mostrar na entrega. No máximo um por visita, e cada um só
// uma vez por pedido: dois pop-ups seguidos em cima de quem acabou de pagar viram incômodo.
import { pedidoParaCrianca } from './ofertaLivroInfantil';
import { conviteDoPedido } from './ofertaConvite';

/**
 * @param {object} order pedido
 * @param {{ pago?: boolean, vistos?: string[] }} estado
 * @returns {'livro'|'convite'|null}
 */
export function escolherOferta(order, { pago = false, vistos = [] } = {}) {
  if (!pago || !order) return null;
  const livro = pedidoParaCrianca(order) && 'livro';
  const convite = conviteDoPedido(order) && 'convite';
  // No chá revelação o bebê ainda não nasceu: a festa vem antes do livro.
  const fila = order.occasion === 'Chá Revelação' ? [convite, livro] : [livro, convite];
  return fila.find((oferta) => oferta && !vistos.includes(oferta)) || null;
}
