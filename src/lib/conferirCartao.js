// Conferência de pagamento no CARTÃO para o atendimento (31/12/2026: a Lia disse "só Pix" para quem
// tinha pagado no cartão, e a conferência só consultava a Efí).
//
// Mesmas regras de api/payments/status: quem decide é o provedor, consultado agora, e a cobrança
// tem que ser DESTE pedido. A gravação continua em applyPaymentApproval.

import { consultarPaymentIntent, avaliarPaymentIntent, retrieveStripeCheckoutSession } from './stripe.js';
import { checkInfinitePayPayment } from './infinitepay.js';
import { skuApprovesMusic } from './pricing.js';

export const ehCobrancaDeCartao = (id) => /^(pi_|cs_|inf_)/.test(String(id || ''));

/**
 * @returns {Promise<{pago: true, pagamento: object} | {pago: false, situacao: 'recusado'|'processando'|'nao_concluido'}>}
 * Lança se o provedor não respondeu: quem chama não pode ler isso como "não pagou".
 */
export async function consultarCartao(id, pedido, env = {}) {
  const txid = String(id);

  if (txid.startsWith('pi_')) {
    const pi = await consultarPaymentIntent(txid, env);
    const r = avaliarPaymentIntent(pi, pedido.id);
    if (r.aprova && skuApprovesMusic(r.sku)) {
      return { pago: true, pagamento: { status: 'approved', transaction_amount: r.valor, method: 'stripe', gateway: 'stripe', sku: r.sku } };
    }
    if (pi?.status === 'processing') return { pago: false, situacao: 'processando' };
    return { pago: false, situacao: pi?.status === 'requires_payment_method' && pi?.last_payment_error ? 'recusado' : 'nao_concluido' };
  }

  if (txid.startsWith('cs_')) {
    const s = await retrieveStripeCheckoutSession(txid, env);
    const dono = s?.client_reference_id || s?.metadata?.orderId;
    const sku = s?.metadata?.sku;
    if (s?.payment_status === 'paid' && dono && [pedido.id, pedido.orderNumber].includes(dono) && (!sku || skuApprovesMusic(sku))) {
      return { pago: true, pagamento: { status: 'approved', transaction_amount: (Number(s.amount_total) || 0) / 100, method: 'stripe', gateway: 'stripe', ...(sku ? { sku } : {}) } };
    }
    return { pago: false, situacao: 'nao_concluido' };
  }

  const c = await checkInfinitePayPayment({ orderNsu: pedido.id, slug: txid.replace(/^inf_/, '') }, env);
  if (!c?.paid) return { pago: false, situacao: 'nao_concluido' };
  // Pago, mas sem valor confirmado: não dá para saber o que liberar. Vai para a equipe.
  if (!(c.paidAmount > 0)) throw new Error('pago_sem_valor');
  return { pago: true, pagamento: { status: 'approved', transaction_amount: c.paidAmount, method: c.captureMethod || 'credit_card', gateway: 'infinitepay' } };
}
