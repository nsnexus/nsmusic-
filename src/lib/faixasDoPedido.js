// Sem banco: usado também na tela do painel.
import { buildOrderAudioHistory } from './audioHistory.js';

/** Faixas do pedido, da versão mais nova para a mais antiga, sem repetir. */
export function faixasDoPedido(order) {
  const vistas = new Set();
  return buildOrderAudioHistory(order || {})
    .sort((a, b) => (b.version || 0) - (a.version || 0))
    .flatMap((v) => (v.audioFiles?.length ? v.audioFiles : [v.audioUrl])
      .map((f) => (typeof f === 'string' ? f : f?.url))
      .map((url, i) => ({ url, versao: v.version, faixa: i + 1, ativa: Boolean(v.active) })))
    .filter((f) => /^https?:\/\//.test(f.url || '') && !vistas.has(f.url) && vistas.add(f.url));
}
