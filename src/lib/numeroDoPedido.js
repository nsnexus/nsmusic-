// Acha o número do pedido (NS-XXXXXXXX-0000-0000) dentro de um texto colado inteiro.
// Pedido do dono 18/12/2026: ele copia a mensagem que o cliente manda ("Olá! Vim do chat de suporte
// do site. Pedido NS-MXQZWKY9-2119-2026") e cola direto na busca, sem ter de selecionar só o número.

const PADRAO = /\bNS-[A-Z0-9]{4,}(?:-[A-Z0-9]+)*/i;

/** O número do pedido que aparece no texto, em maiúsculas, ou '' se não houver. */
export function numeroDoPedidoNoTexto(texto) {
  const m = String(texto || '').match(PADRAO);
  return m ? m[0].toUpperCase() : '';
}

/** Texto para buscar: só o número do pedido quando o texto colado tem um; senão o texto como veio. */
export function termoDeBusca(texto) {
  const bruto = String(texto || '').trim();
  return numeroDoPedidoNoTexto(bruto) || bruto;
}
