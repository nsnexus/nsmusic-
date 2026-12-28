// "Minha voz" vale para as músicas da mesma compra, não só para o pedido em que foi paga
// (28/12/2026: cliente com a voz paga e Pacote Família via "R$ 14,90" de novo em algumas músicas).
//
//  - música principal e a bônus dela: pagou numa, vale na outra;
//  - Pacote Família: a voz paga em qualquer pedido do mesmo telefone vale para o pacote inteiro.
//
// O acesso é calculado na leitura e NÃO é gravado: assim o estorno da voz tira o acesso de todas, e o
// painel (que conta hasCustomVoiceAccess como venda de voz) não soma a mesma venda várias vezes.

import { pedidoEhGeracaoExtra, totalGeracoesExtras } from './geracoesExtrasRegras.js';

const ler = (o, campo) => (o ? (o[campo] ?? o.extras?.[campo]) : undefined);

export function temVozPropria(order) {
  return Boolean(ler(order, 'hasCustomVoiceAccess') || ler(order, 'customVoiceAddonPaid'));
}

const pago = (o) => ['PAGO', 'PAGAMENTO_APROVADO'].includes(o?.paymentStatus) || Boolean(ler(o, 'isSecondGeneration'));
const daFamilia = (o) => totalGeracoesExtras(o) > 0 || pedidoEhGeracaoExtra(o);

async function buscarVozPagaNoTelefone(phone, env) {
  const { generatePhoneVariants } = await import('./orderLookup.js');
  const variants = generatePhoneVariants(phone);
  if (variants.length === 0) return false;
  const { getSupabaseEdge } = await import('./supabase-edge.js');
  const supabase = getSupabaseEdge(env);
  if (!supabase) return false;
  const { data, error } = await supabase
    .from('orders')
    .select('id')
    .in('customer_phone', variants.slice(0, 25))
    .in('payment_status', ['PAGO', 'PAGAMENTO_APROVADO'])
    .is('deleted_at', null)
    .or('extras->>customVoiceAddonPaid.eq.true,extras->>hasCustomVoiceAccess.eq.true')
    .limit(1);
  if (error) throw new Error(error.message);
  return Array.isArray(data) && data.length > 0;
}

/** `vinculado`: a principal (se `order` é a bônus) ou a bônus (se é a principal). */
export async function temAcessoVoz(order, vinculado = null, env = {}, { buscar = buscarVozPagaNoTelefone } = {}) {
  if (!order) return false;
  if (temVozPropria(order)) return true;
  if (!pago(order)) return false;
  if (temVozPropria(vinculado)) return true;
  const phone = order.customerPhone || vinculado?.customerPhone;
  if (!phone || !(daFamilia(order) || daFamilia(vinculado))) return false;
  try {
    return await buscar(phone, env);
  } catch (err) {
    console.warn('[acessoVoz] Falha ao procurar a voz paga do cliente:', err?.message);
    return false;
  }
}
