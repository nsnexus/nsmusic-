import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { getOrder } from '@/lib/supabaseDb';
import { requireAdmin } from '@/lib/auth';
import { getPriceForSku } from '@/lib/pricing';
import { isUSOrder } from '@/lib/country';
import { getEfiMode, getEfiCnpjKey, getReceivedPix } from '@/lib/efi';
import { generateStaticPixPayload } from '@/lib/pixStatic';
import { extractReceiptData } from '@/lib/receiptVerification';
import { avaliarPixCaixa, CAIXA_SKUS, CAIXA_MIMES, CAIXA_MAX_BASE64, isE2e } from '@/lib/pixCaixa';
import { applyPaymentApproval } from '@/lib/payments';
import { opcoesDeAprovacao } from '@/lib/segundoPlano';
import { numeroDoDono } from '@/lib/ownerPhone';
import { sendWhatsAppTextMessage } from '@/lib/whatsapp';

export const runtime = 'edge';
const table = 'caixa_pix_attempts';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const columns = 'id,order_id,sku,amount,reference,created_at,status,submitted_e2e,confirmed_e2e,bank_result,receipt_mime';
const json = (v, status = 200) => NextResponse.json(v, { status, headers: { 'Cache-Control': 'no-store' } });
function context() { try { return getRequestContext()?.env || {}; } catch { return {}; } }
async function enabled(sb, env) {
  if (!sb || getEfiMode(env) !== 'production' || !getEfiCnpjKey(env)) return false;
  const { data, error } = await sb.from('config').select('valor').eq('chave','site').maybeSingle();
  return !error && data?.valor?.pixCaixaEnabled === true;
}
const paid = o => ['PAGO','PAGAMENTO_APROVADO'].includes(o?.paymentStatus);
async function bankLookup(attempt, e2e, env) {
  if (!isE2e(e2e)) return { result: 'unreadable', pix: null };
  try {
    const pix = await getReceivedPix(e2e, env);
    return { result: avaliarPixCaixa(pix, attempt, e2e), pix };
  } catch { return { result: 'bank_unavailable', pix: null }; }
}
async function approve(sb, a, e2e, pix, manual, env) {
  const claim = await sb.rpc('claim_caixa_pix', { p_attempt_id: a.id, p_e2e: e2e, p_bank_ref: String(pix.txid || '').trim(), p_amount: Number(pix.valor), p_manual: manual });
  if (claim.error || claim.data !== true) return json({ status: 'manual_review', message: 'Pagamento não vinculado. A equipe precisa conferir; não pague novamente.' }, 409);
  // skuServidor: o SKU que o nosso servidor gravou na tentativa (a.sku), não algo vindo do cliente.
  const r = await applyPaymentApproval(a.order_id, e2e, { status: 'approved', transaction_amount: Number(pix.valor), skuServidor: a.sku }, env, opcoesDeAprovacao());
  if (!r.applied && r.reason !== 'already_processed') return json({ status: 'manual_review', message: 'Recebimento localizado, mas a liberação ainda precisa de conferência.' }, 409);
  await sb.from(table).eq('id', a.id).update({ status: 'approved', bank_result: 'matched', receipt_base64: null, receipt_mime: null, updated_at: new Date().toISOString() });
  return json({ status: 'approved', approved: true });
}

export async function GET(req) {
  const env = context(), sb = getSupabaseEdge(env);
  const q = new URL(req.url).searchParams;
  if (!q.has('orderId') && !q.has('receipt')) {
    const active = await enabled(sb, env);
    // Mesmo desativada, quem já iniciou o Pix pode enviar comprovante após recarregar a página.
    const checkoutOrderId = q.get('checkoutOrderId') || '';
    const sku = q.get('sku') || '';
    if (!active && sb && /^[A-Za-z0-9_-]{6,64}$/.test(checkoutOrderId) && CAIXA_SKUS.includes(sku)) {
      const { data: a, error } = await sb.from(table).select('id,amount,status').eq('order_id',checkoutOrderId).eq('sku',sku).maybeSingle();
      if (!error && a && a.status !== 'approved') return json({ enabled: false, existing: { attemptId:a.id, amount:Number(a.amount), status:a.status } });
    }
    return json({ enabled: active });
  }
  const auth = await requireAdmin(req, env);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  if (!sb) return json({ error: 'Banco indisponível.' }, 503);
  if (q.has('receipt')) {
    const id = q.get('receipt');
    if (!uuid.test(id)) return json({ error: 'Identificador inválido.' }, 400);
    const { data, error } = await sb.from(table).select('receipt_base64,receipt_mime').eq('id',id).maybeSingle();
    if (error || !data?.receipt_base64 || !CAIXA_MIMES.includes(data.receipt_mime)) return json({ error: 'Arquivo não encontrado.' }, 404);
    const ext = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}[data.receipt_mime];
    return new Response(Uint8Array.from(atob(data.receipt_base64), c => c.charCodeAt(0)), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="comprovante.' + ext + '"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  const { data, error } = await sb.from(table).select(columns).eq('order_id', q.get('orderId')).order('created_at',{ascending:false});
  if (error) return json({ error: 'Conferência indisponível.' }, 503);
  return json({ attempts: data || [] });
}
export async function POST(req) {
  const env = context(), sb = getSupabaseEdge(env);
  if (!sb) return json({ error: 'Pagamento indisponível.' }, 503);
  try {
    const b = await req.json();
    if (b.action === 'admin_verify') {
      const auth = await requireAdmin(req, env);
      if (!auth.ok) return json({ error: auth.error }, auth.status);
      if (!uuid.test(String(b.attemptId || ''))) return json({ error: 'Identificador inválido.' }, 400);
      const { data: a, error } = await sb.from(table).select(columns).eq('id', b.attemptId).maybeSingle();
      if (error || !a || !['review','claimed'].includes(a.status)) return json({ error: 'Nenhum comprovante pendente.' }, 404);
      const e2e = String(b.e2e || a.confirmed_e2e || a.submitted_e2e || '').trim();
      const { result, pix } = await bankLookup(a, e2e, env);
      if (result !== 'matched' && !(result === 'unlinked' && b.confirmedInStatement === true)) return json({ error: 'Não foi possível vincular com segurança. Confira o extrato e o ID da transferência.', bankResult: result }, 409);
      return await approve(sb, a, e2e, pix, result === 'unlinked', env);
    }
    const orderId = String(b.orderId || '');
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) return json({ error: 'Pedido inválido.' }, 400);
    if (b.action === 'start') {
      if (!(await enabled(sb, env))) return json({ error: 'Opção Caixa temporariamente indisponível.' }, 503);
      const sku = String(b.sku || '');
      if (!CAIXA_SKUS.includes(sku)) return json({ error: 'Pacote não disponível nesta opção.' }, 400);
      const order = await getOrder(orderId, env);
      if (!order || isUSOrder(order) || paid(order)) return json({ error: 'Pedido indisponível ou já pago.' }, 409);
      const { data: a, error } = await sb.rpc('start_caixa_pix', { p_order_id: order.id, p_sku: sku, p_amount: getPriceForSku(sku) });
      if (error || !a?.id) return json({ error: 'Não foi possível preparar o Pix alternativo.' }, 503);
      const key = getEfiCnpjKey(env);
      return json({ attemptId: a.id, status: a.status, amount: Number(a.amount), key, qrCode: generateStaticPixPayload(Number(a.amount), order.id, key, a.reference, a.reference).pixCopiaECola });
    }
    // Desativar a opção não bloqueia quem já pagou e precisa enviar o comprovante.
    if (b.action !== 'verify' || !uuid.test(String(b.attemptId || ''))) return json({ error: 'Requisição inválida.' }, 400);
    if (!CAIXA_MIMES.includes(b.mimeType) || typeof b.imageBase64 !== 'string' || !b.imageBase64.length || b.imageBase64.length > CAIXA_MAX_BASE64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.imageBase64)) return json({ error: 'Envie uma foto JPG/PNG/WebP ou PDF de até 4 MB.' }, 400);
    const { data: a, error } = await sb.rpc('begin_caixa_pix_check', { p_attempt_id: b.attemptId, p_order_id: orderId });
    if (error || !a?.id) return json({ error: 'Aguarde antes de tentar novamente ou procure o suporte.' }, 429);
    let extracted;
    try { extracted = await extractReceiptData(b.imageBase64, b.mimeType, env); } catch {}
    const e2e = isE2e(extracted?.e2eId) ? extracted.e2eId : null;
    const { result, pix } = await bankLookup(a, e2e, env);
    if (result === 'matched') {
      const response = await approve(sb, a, e2e, pix, false, env);
      if (response.ok) return response;
      // A transferência pode estar vinculada a outro pedido. Guardar comprovante, nunca liberar outra cobrança.
    }
    const saved = await sb.from(table).eq('id',a.id).in('status',['open','review']).update({ status:'review', submitted_e2e:e2e, bank_result:result, receipt_mime:b.mimeType, receipt_base64:b.imageBase64, updated_at:new Date().toISOString() });
    if (saved.error || !saved.data?.length) {
      return json({ status:'manual_review', message:'Não foi possível finalizar a conferência. Não pague novamente; entre em contato com o suporte.' }, 409);
    }
    if (a.status !== 'review') {
      try {
        await sendWhatsAppTextMessage(numeroDoDono(env), 'PIX CAIXA • comprovante para conferir\nPedido: ' + a.order_id + '\nPacote: ' + a.sku + ' • R$ ' + Number(a.amount).toFixed(2) + '\nResultado: ' + result + '\nhttps://nsmusic.ia.br/admin/pedidos/' + encodeURIComponent(a.order_id), env);
      } catch {}
    }
    return json({ status: 'manual_review', message: result === 'unlinked' ? 'Recebimento localizado na Efí. A equipe vai conferir a qual pedido pertence. Não pague novamente.' : 'Comprovante recebido. A equipe vai conferir o pagamento. Não pague novamente.' });
  } catch (err) {
    console.warn('[pix-caixa] falha', err?.name);
    return json({ error: 'Não foi possível concluir. Se já pagou, não pague novamente.' }, 503);
  }
}
