import { getChargeStatus, pedidoDaDescricaoDaCobranca } from './efi.js';

// txid da cobrança → pedido: tabela das cobranças, depois a cobrança atual do pedido e, por último,
// a descrição que a própria cobrança guarda na Efí ("Pedido NS Music <id>").
export async function pedidoDoTxid(supabase, txid, env) {
  if (!txid || !/^[A-Za-z0-9]{26,35}$/.test(txid)) return '';
  try {
    const r = await supabase.from('order_payment_intents').select('order_id').eq('txid', txid).limit(1);
    if (r.data?.[0]?.order_id) return String(r.data[0].order_id);
  } catch (e) { /* segue para a próxima forma */ }
  try {
    const r = await supabase.from('orders').select('id').eq('extras->>paymentIntentId', txid).limit(1);
    if (r.data?.[0]?.id) return String(r.data[0].id);
  } catch (e) { /* segue */ }
  try {
    const cob = await getChargeStatus(txid, env);
    return pedidoDaDescricaoDaCobranca(cob?.solicitacaoPagador);
  } catch (e) {
    return '';
  }
}
