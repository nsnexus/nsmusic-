// "Gerar de novo todos que falharam" (painel, 08/12/2026): depois da queda da Kie (domínio fora do
// ar das ~17h às ~19h), dezenas de pedidos ficaram parados em "letra gerada" com falha na geração,
// e o dono teria de abrir um por um. Só pedidos PAGOS (ou bônus de um pedido pago), com letra,
// sem música e com falha nas últimas 24 h.

import { isBonusOrder } from './trafficSource.js';
import { buildSunoPayload } from './sunoPayload.js';

const PAGO = new Set(['PAGO', 'PAGAMENTO_APROVADO']);
const JA_TEM_OU_GERANDO = new Set(['GERANDO_AUDIO', 'AUDIO_GERADO', 'FINALIZADO', 'ENTREGUE']);
export const LIMITE_POR_VEZ = 12;

function temMusica(p) {
  return Boolean(p?.audioUrl) || (Array.isArray(p?.audioFiles) && p.audioFiles.length > 0);
}

export function selecionarParaRegerar(pedidos = [], agora = new Date()) {
  const desde = agora.getTime() - 24 * 3600 * 1000;
  return pedidos.filter((p) => {
    if (!p || p.deletedAt || !p.sunoError || temMusica(p)) return false;
    if (JA_TEM_OU_GERANDO.has(String(p.productionStatus || '')) || p.gerandoNovaVersao) return false;
    if (!String(p.lyrics || '').trim()) return false;
    const quando = Date.parse(p.sunoErrorAt || p.updatedAt || 0) || 0;
    if (quando < desde) return false;
    return PAGO.has(String(p.paymentStatus || '')) || isBonusOrder(p);
  });
}

/** Mesmo pedido de geração que o painel faz: a letra e as tags já salvas (ou as do estilo). */
export function payloadDoPedido(p) {
  const tags = String(p?.sunoPrompt || '').trim() || buildSunoPayload(p).tags;
  return { prompt: p.lyrics, tags };
}
