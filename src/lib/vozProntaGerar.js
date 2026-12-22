// Quando a voz do cliente fica pronta (gravação nova ou renovação), a música com a voz dele é
// gerada na hora — 10/12/2026: as vozes da Kie expiravam em menos de 1 dia e, quando o dono ia
// gerar, a voz já não valia. Só pedidos pagos, com letra, com ESTA voz vinculada e sem geração em
// andamento; a mesma geração do botão do painel (letra e tags salvas).

import { estaGerandoMusica } from './suno.js';
import { registrarGeracao } from './origemVersao.js';
import { payloadDoPedido } from './regerarFalhas.js';

const PAGO = new Set(['PAGO', 'PAGAMENTO_APROVADO']);

export function podeGerarComVoz(pedido, voiceId) {
  if (!pedido || pedido.deletedAt) return false;
  const vozDoPedido = pedido.customVoiceId || pedido.extras?.customVoiceId;
  if (!voiceId || vozDoPedido !== voiceId) return false;
  if (pedido.isCustomVoice === false || pedido.extras?.isCustomVoice === false) return false;
  if (!PAGO.has(String(pedido.paymentStatus || ''))) return false;
  if (!String(pedido.lyrics || '').trim()) return false;
  return !estaGerandoMusica(pedido);
}

/**
 * @param {string[]} orderIds pedidos a conferir
 * @returns {Promise<string[]>} pedidos cuja geração a Kie aceitou
 */
export async function gerarComVozPronta(orderIds, voiceId, env = {}, deps = {}) {
  const { getOrder } = deps.getOrder ? deps : await import('./supabaseDb.js');
  const gerar = deps.requestSunoGeneration || (await import('./suno.js')).requestSunoGeneration;
  const iniciados = [];
  for (const id of [...new Set(orderIds.filter(Boolean))].slice(0, 3)) {
    try {
      const pedido = await getOrder(id, env);
      if (!podeGerarComVoz(pedido, voiceId)) continue;
      const r = await gerar({ orderId: pedido.id, ...payloadDoPedido(pedido), useCustomVoice: true }, env);
      if (r?.ok) {
        iniciados.push(pedido.id);
        await (deps.registrarGeracao || registrarGeracao)(pedido.id, { taskId: r.taskId, por: 'auto', tipo: 'voz' }, env);
      }
      else console.warn('[vozProntaGerar] A geração com a voz não começou:', r?.motivo || r?.status);
    } catch (err) {
      console.warn('[vozProntaGerar] Falha ao gerar com a voz pronta:', err?.message);
    }
  }
  return iniciados;
}
