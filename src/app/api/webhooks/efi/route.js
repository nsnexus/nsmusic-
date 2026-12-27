import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { opcoesDeAprovacao } from '@/lib/segundoPlano';
import { applyPaymentApproval } from '@/lib/payments';
import { applyGatewayPaymentApproval } from '@/lib/gateway';
import { getChargeStatus } from '@/lib/efi';
import { confirmedPixAmount } from '@/lib/confirmedPixAmount';
import { aprovacaoNaoGravada } from '@/lib/aprovacaoGravada';

export const runtime = 'edge';

function isValidSecret(req, env) {
  const expected = String(env?.EFI_WEBHOOK_SECRET || process.env.EFI_WEBHOOK_SECRET || '').trim();
  if (!expected) {
    console.error('[webhooks/efi] EFI_WEBHOOK_SECRET não configurado — rejeitando requisição (fail-closed).');
    return false;
  }
  const { searchParams } = new URL(req.url);
  // A Efí ACRESCENTA "/pix" ao final da URL cadastrada ao enviar cada notificação (documentado em
  // dev.efipay.com.br/docs/api-pix/webhooks — por isso eles recomendam terminar a URL com
  // "&ignorar="). O webhook foi cadastrado como "...?secret=XXX", então o que chega é
  // "secret=XXX/pix": a comparação estrita falhava e TODA notificação era descartada em silêncio —
  // o pagamento só convergia pelo polling do navegador ou pelo botão manual do painel.
  // Aceitamos o sufixo "/pix" (e qualquer caminho depois de "/", que nunca faz parte do segredo).
  const raw = String(searchParams.get('secret') || '');
  const received = raw.split('/')[0].trim();
  const fallbackExpected = String(
    env?.EFI_CONTA2_WEBHOOK_SECRET ||
    process.env.EFI_CONTA2_WEBHOOK_SECRET ||
    env?.EFI_FALLBACK_WEBHOOK_SECRET ||
    process.env.EFI_FALLBACK_WEBHOOK_SECRET ||
    ''
  ).trim();
  return Boolean(received && (received === expected || (fallbackExpected && received === fallbackExpected)));
}

async function findOrderIdByTxid(txid, env = {}) {
  if (!txid) return null;
  const cleanTxid = String(txid).trim();
  try {
    const { getSupabaseEdge } = await import('@/lib/supabase-edge');
    const supabase = getSupabaseEdge(env);
    if (supabase) {
      // 1. Busca primeiro na tabela order_payment_intents (todo PIX criado é indexado por txid)
      const { data: intentRows, error: intentErr } = await supabase
        .from('order_payment_intents')
        .select('order_id')
        .eq('txid', cleanTxid)
        .limit(1);
      if (intentErr) throw Object.assign(new Error(intentErr.message), { bancoFalhou: true });

      if (Array.isArray(intentRows) && intentRows[0]?.order_id) {
        return intentRows[0].order_id;
      }

      // 2. Fallback na tabela orders (extras->>paymentIntentId)
      const { data, error } = await supabase
        .from('orders')
        .select('id')
        .eq('extras->>paymentIntentId', cleanTxid)
        .limit(1);

      if (!error && Array.isArray(data) && data.length > 0) {
        return data[0].id;
      }

      // 3. Fallback para cobranças anteriores do mesmo pedido
      const { data: dataOld } = await supabase
        .from('orders')
        .select('id')
        .contains('extras->previousPaymentIntentIds', JSON.stringify([cleanTxid]))
        // Sem índice nesse campo: a janela evita ler a tabela inteira a cada Pix desconhecido.
        // Pedido não pago é apagado com 10 dias.
        .gte('created_at', new Date(Date.now() - 12 * 24 * 3600 * 1000).toISOString())
        .limit(1);

      if (dataOld && dataOld.length > 0) {
        return dataOld[0].id;
      }
    }
  } catch (sbErr) {
    if (sbErr?.bancoFalhou) throw sbErr; // não é "pedido inexistente": quem chamou tenta de novo
    console.warn('[Webhook Efí] Erro ao buscar pedido no Supabase por txid:', sbErr.message);
  }
  return null;
}

// A Efí recebe sempre 200 e não avisa de novo: com o banco ou a Efí falhando, a nova tentativa é aqui.
const ESPERAS_MS = [1000, 2500];
async function processarComTentativas(item, env) {
  for (let i = 0; ; i++) {
    try {
      await processPixItem(item, env);
      return;
    } catch (err) {
      console.warn(`[Webhook Efí] Tentativa ${i + 1} falhou:`, err.message);
      if (i >= ESPERAS_MS.length) return; // sobra o cron de 5 em 5 min
      await new Promise((ok) => setTimeout(ok, ESPERAS_MS[i]));
    }
  }
}

async function processPixItem(item, env) {
  const txid = item?.txid;
  if (!txid) return;

  let charge;
  try {
    charge = await getChargeStatus(txid, env);
  } catch (err) {
    throw new Error(`confirmar cobrança na Efí: ${err.message}`);
  }

  if (!charge || charge.status !== 'CONCLUIDA') return;

  const transactionAmount = Number(charge.valor?.original);
  // Créditos não pertencem a um pedido. Ainda assim, só entram no saldo depois da
  // reconsulta à Efí acima; a função SQL é idempotente por txid.
  try {
    const { approveCreditPurchase } = await import('@/lib/credits');
    const creditResult = await approveCreditPurchase(txid, confirmedPixAmount(charge), env);
    if (creditResult?.found) return;
  } catch (creditErr) {
    console.warn('[Webhook Efí] Falha ao processar créditos:', creditErr.message);
  }
  let orderId = await findOrderIdByTxid(txid, env);

  if (!orderId && charge.solicitacaoPagador) {
    const match = charge.solicitacaoPagador.match(/Pedido NS Music\s+([A-Za-z0-9_-]+)/i);
    if (match && match[1]) {
      const candidateId = match[1];
      const { findOrderByIdOrNumber } = await import('@/lib/orderLookup');
      const order = await findOrderByIdOrNumber(candidateId, env);
      if (order?.id) {
        orderId = order.id;
        const { updateOrder } = await import('@/lib/supabaseDb');
        await updateOrder(order.id, { paymentIntentId: txid }, env).catch(() => {});
      }
    }
  }

  if (orderId) {
    const resultado = await applyPaymentApproval(orderId, txid, { status: 'approved', transaction_amount: transactionAmount }, env, opcoesDeAprovacao());
    if (aprovacaoNaoGravada(resultado)) throw new Error(`aprovação não gravada: ${resultado.reason}`);
    return;
  }

  const gatewayResult = await applyGatewayPaymentApproval(txid, { status: 'approved', transaction_amount: transactionAmount }, env);
  if (gatewayResult?.applied) {
    console.log(`[Webhook Efí] Pagamento de gateway (${gatewayResult.chargeData?.appId}) aprovado com sucesso para txid: ${txid}`);
    return;
  }

  console.warn('[Webhook Efí] Nenhum pedido ou cobrança de gateway encontrado para o txid recebido:', txid);
}

export async function POST(req) {
  try {
    let env = {};
    try {
      const ctx = getRequestContext();
      if (ctx?.env) env = ctx.env;
    } catch (e) {}

    if (!isValidSecret(req, env)) {
      console.warn('[Webhook Efí] Segredo da URL inválido, ignorando notificação.');
      return NextResponse.json({ success: true }, { status: 200 });
    }

    let body = {};
    try {
      body = await req.json();
    } catch (e) {}

    const items = Array.isArray(body?.pix) ? body.pix : [];
    const trabalho = Promise.all(items.map((item) => processarComTentativas(item, env)));
    opcoesDeAprovacao().emSegundoPlano?.(trabalho); // continua se a Efí desistir de esperar
    await trabalho;

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error('Erro no processamento do Webhook Efí:', error.message);
    return NextResponse.json({ success: true }, { status: 200 });
  }
}
