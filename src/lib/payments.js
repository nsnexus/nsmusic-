// Ponto único de aprovação de pagamento, consumido por api/webhooks/efi e por api/payments/status
// (M-18 no AUDIT_REPORT.md — antes essa lógica estava duplicada e já tinha divergido entre os dois
// arquivos). Agnóstico de provedor: recebe um objeto normalizado { status, transaction_amount },
// hoje montado a partir da consulta à API Pix da Efí (antes, do Mercado Pago).
//
// Garante, nesta ordem:
//   - idempotência por paymentId via checagem sequencial getOrder + updateOrder (A-09);
//   - paymentStatus só é escrito quando o SKU realmente aprova a música (C-09), nunca no add-on isolado;
//   - o SKU vem do paymentIntent persistido em /api/payments/create, não de uma heurística de valor (A-13);
//   - estados de estorno/cancelamento revogam acesso já concedido, o que nunca era tratado antes.

import { dispararSeparacaoVps, resolverEndpointSeparacao } from './playbackVps.js';
import { getOrder, updateOrder } from './supabaseDb.js';
import { SKU_PRICES, skuApprovesMusic, skuGrantsVideoAccess, skuGrantsCartaAccess, skuGrantsRetrospectivaAccess, skuGrantsCustomVoiceAccess, getPriceForSku, brindesPorValorPago, geracoesExtrasDoSku } from './pricing.js';
import { resolveDeliveryUrl } from './whatsappTemplates.js';
import { sendMetaPurchaseEvent } from './metaCapi.js';
import { sendTikTokPurchaseEvent } from './tiktokCapi.js';
import { isOrderFromMeta, isOrderFromTikTok } from './trafficSource.js';
import { isStripePayment, calculateStripeFee, calculateStripeNet, getPayoutStatus } from './paymentFees.js';
import { DOMINIO_CANONICO } from './siteUrl.js';

const REVOKING_STATUSES = new Set(['cancelled', 'refunded', 'charged_back']);

// Trava em memória para impedir aprovações simultâneas do mesmo pedido e txid no mesmo isolate
const activePaymentApprovals = new Set();

/**
 * Aplica uma transição de estado de pagamento a um pedido.
 * @param {string} orderId
 * @param {string|number} paymentId txid (Efí) que identifica a cobrança
 * @param {{status: string, transaction_amount?: number}} payment
 * @param {object} env contexto de ambiente resolvido pela rota chamadora — usado só para o evento
 *   de Purchase da Meta Conversions API (META_CAPI_ACCESS_TOKEN); opcional, sem ele o evento
 *   simplesmente não é enviado (log de aviso, nunca falha a aprovação em si).
 * @returns {Promise<{applied: boolean, reason?: string, revoked?: boolean, sku?: string}>}
 */
export async function applyPaymentApproval(orderId, paymentId, payment, env = {}, opcoes = {}) {
  if (!orderId || !paymentId || !payment) {
    return { applied: false, reason: 'missing_arguments' };
  }

  const status = payment.status;

  if (REVOKING_STATUSES.has(status)) {
    return revokeApproval(orderId, paymentId, status, env);
  }

  if (status !== 'approved') {
    return { applied: false, reason: 'not_approved', status };
  }

  const approvalLockKey = `${orderId}_${paymentId}`;
  if (activePaymentApprovals.has(approvalLockKey)) {
    console.log(`[payments] Aprovação concorrente em andamento para ${orderId} (${paymentId}). Ignorando.`);
    return { applied: false, reason: 'concurrent_approval_in_progress' };
  }
  activePaymentApprovals.add(approvalLockKey);

  let txResult;
  try {
    const orderData = await getOrder(orderId, env);
    if (!orderData) {
      txResult = { applied: false, reason: 'order_not_found' };
    } else {
      // O SKU tem que ser o da cobrança QUE ESTÁ SENDO PAGA (identificada pelo txid), não o da
      // última cobrança criada no pedido.
      const skuByTxid = orderData.paymentIntentSkuByTxid || {};
      const skuForThisTxid = skuByTxid[String(paymentId)];
      const hasIntentId = Boolean(orderData.paymentIntentId);
      const isCurrentIntent = !hasIntentId || String(orderData.paymentIntentId) === String(paymentId);

      // Quando o id recebido não é um txid registrado (ex.: e2eId lido de comprovante), procura entre
      // as cobranças DESTE pedido a que tem exatamente o valor pago. Antes caía direto em 'audio_only'
      // e um combo de 16,90 aprovava só a música, sem vídeo e carta.
      const amountByTxid = orderData.paymentIntentAmountByTxid || {};
      const valorRecebido = Number(payment.transaction_amount);
      const skusPeloValor = Number.isFinite(valorRecebido)
        ? Array.from(new Set(Object.entries(amountByTxid)
          .filter(([, valor]) => Math.abs(Number(valor) - valorRecebido) < 0.01)
          .map(([txid]) => skuByTxid[txid])
          .filter(Boolean)))
        : [];
      const skuPeloValor = skusPeloValor.length === 1 ? skusPeloValor[0] : null;

      // Cartão da Stripe: o SKU vem da metadata do PaymentIntent/sessão, que só o NOSSO servidor
      // grava (chave secreta). Serve quando o registro do txid no pedido ainda não chegou ao banco
      // (a rota do intent grava em segundo plano) — sem isto um Google Pay rápido caía no SKU de
      // outra cobrança do pedido. Só vale se o SKU existe no catálogo e o valor pago bate com ele.
      const skuStripe = String(payment?.sku || '').trim();
      const skuDaStripe = isStripePayment(paymentId) && payment?.gateway === 'stripe'
        && Object.prototype.hasOwnProperty.call(SKU_PRICES, skuStripe)
        && (skuStripe === 'impacto' || Math.abs(Number(getPriceForSku(skuStripe)) - valorRecebido) < 0.01)
        ? skuStripe : null;

      const sku = skuForThisTxid
        || skuDaStripe
        || (isCurrentIntent ? orderData.paymentIntentSku : null)
        || skuPeloValor
        || (Math.abs(valorRecebido - 6.90) < 0.01 ? 'video_addon' : 'audio_only');

      if (!skuForThisTxid && !isCurrentIntent) {
        console.warn(`[payments] txid sem SKU registrado e diferente do intent atual — SKU inferido por valor: ${sku}`);
      }

      // Ajuste pago pelo chat de suporte: não mexe em paymentStatus nem em add-on — só
      // executa o ajuste que ficou pendente no pedido. Fluxo isolado em ajustePago.js para não
      // misturar com a escada de SKUs acima (e sem disparar Purchase de Meta/TikTok).
      if (sku === 'ajuste_musica') {
        const { aplicarAjustePago } = await import('./ajustePago.js');
        const aplicacao = aplicarAjustePago(orderData, String(paymentId), payment, env);
        // Continua mesmo se quem chamou desconectar (cliente fechou o chat, webhook com timeout
        // curto): a cobrança já fica marcada como aplicada antes de a gravação ser pedida.
        try {
          const { opcoesDeAprovacao } = await import('./segundoPlano.js');
          const manter = opcoes.emSegundoPlano || opcoesDeAprovacao().emSegundoPlano;
          if (manter) manter(aplicacao.catch(() => {}));
        } catch (err) {
          console.warn('[payments] Ajuste sem segundo plano:', err?.message);
        }
        txResult = await aplicacao;
        return txResult;
      }

      const isVideoOnly = sku === 'video_addon';
      const isPlaybackOnly = sku === 'playback_addon';
      const isCartaOnly = sku === 'carta_addon';
      const isRetroOnly = sku === 'retrospectiva_addon';
      const isKaraokeOnly = sku === 'karaoke_addon';
      const isVoiceOnly = sku === 'custom_voice_addon';
      const isSecondSongOnly = sku === 'segunda_musica' || sku === 'creditos_pos_compra_1';
      const isAddonOnly = isVideoOnly || isPlaybackOnly || isCartaOnly || isRetroOnly || isKaraokeOnly || isVoiceOnly || isSecondSongOnly;
      const dedupKey = isVideoOnly ? 'videoPaymentId'
        : isPlaybackOnly ? 'playbackPaymentId'
        : isCartaOnly ? 'cartaPaymentId'
        : isRetroOnly ? 'retrospectivaPaymentId'
        : isKaraokeOnly ? 'karaokePaymentId'
        : isVoiceOnly ? 'customVoicePaymentId'
        : isSecondSongOnly ? 'secondSongPaymentId'
        : 'paymentId';

      const existingPaymentId = String(orderData[dedupKey] || '').trim().toUpperCase();
      const currentTxid = String(paymentId).trim().toUpperCase();

      // Idempotência: mesmo paymentId já aplicado antes (webhook e polling correndo em paralelo).
      if (existingPaymentId && existingPaymentId === currentTxid) {
        txResult = { applied: false, reason: 'already_processed', sku };
      } else if (!isAddonOnly && (orderData.paymentStatus === 'PAGAMENTO_APROVADO' || orderData.paymentStatus === 'PAGO')) {
        console.log(`[payments] Pedido ${orderId} já aprovado no banco de dados. Ignorando re-aprovação concorrente da música.`);
        txResult = { applied: false, reason: 'already_processed', sku };
      } else {
        const nowIso = new Date().toISOString();
        const updates = { updatedAt: nowIso };
        const valorPago = Number(payment.transaction_amount) || 0;
        const isStripe = isStripePayment(paymentId) || payment?.method === 'stripe' || payment?.gateway === 'stripe';
        const stripeFee = isStripe ? calculateStripeFee(valorPago) : 0;
        const netAmount = isStripe ? calculateStripeNet(valorPago) : valorPago;
        const payoutEstimatedAt = isStripe ? getPayoutStatus(nowIso).releaseDate?.toISOString() : null;

        if (isStripe) {
          updates.paymentMethod = 'credit_card';
          updates.paymentGateway = 'stripe';
        } else if (!orderData.paymentMethod) {
          updates.paymentMethod = 'pix';
          updates.paymentGateway = 'efi';
        }

        if (isVideoOnly) {
          updates.hasVideoAccess = true;
          updates.videoAddonPaid = true;
          updates.videoPaymentId = String(paymentId);
          updates.videoPaidAt = nowIso;
          updates.videoPaidAmount = valorPago;
          if (isStripe) {
            updates.videoStripeFee = stripeFee;
            updates.videoNetAmount = netAmount;
            updates.videoPayoutEstimatedAt = payoutEstimatedAt;
          }
        } else if (isPlaybackOnly) {
          updates.hasPlaybackAccess = true;
          updates.playbackAddonPaid = true;
          updates.playbackPaymentId = String(paymentId);
          updates.playbackPaidAt = nowIso;
          updates.playbackPaidAmount = valorPago;
          if (isStripe) {
            updates.playbackStripeFee = stripeFee;
            updates.playbackNetAmount = netAmount;
            updates.playbackPayoutEstimatedAt = payoutEstimatedAt;
          }
        } else if (isRetroOnly) {
          updates.hasRetrospectivaAccess = true;
          updates.retrospectivaAddonPaid = true;
          updates.retrospectivaPaymentId = String(paymentId);
          updates.retrospectivaPaidAt = nowIso;
          updates.retrospectivaPaidAmount = valorPago;
          if (isStripe) {
            updates.retrospectivaStripeFee = stripeFee;
            updates.retrospectivaNetAmount = netAmount;
            updates.retrospectivaPayoutEstimatedAt = payoutEstimatedAt;
          }
        } else if (isCartaOnly) {
          updates.hasCartaAccess = true;
          updates.cartaAddonPaid = true;
          updates.cartaPaymentId = String(paymentId);
          updates.cartaPaidAt = nowIso;
          updates.cartaPaidAmount = valorPago;
          if (isStripe) {
            updates.cartaStripeFee = stripeFee;
            updates.cartaNetAmount = netAmount;
            updates.cartaPayoutEstimatedAt = payoutEstimatedAt;
          }
        } else if (isKaraokeOnly) {
          updates.hasKaraokeAccess = true;
          updates.karaokeAddonPaid = true;
          updates.karaokePaymentId = String(paymentId);
          updates.karaokePaidAt = nowIso;
          updates.karaokePaidAmount = valorPago;
          if (isStripe) {
            updates.karaokeStripeFee = stripeFee;
            updates.karaokeNetAmount = netAmount;
            updates.karaokePayoutEstimatedAt = payoutEstimatedAt;
          }
        } else if (isVoiceOnly) {
          updates.hasCustomVoiceAccess = true;
          updates.customVoiceAddonPaid = true;
          updates.customVoicePaymentId = String(paymentId);
          updates.customVoicePaidAt = nowIso;
          updates.customVoicePaidAmount = valorPago;
          if (isStripe) {
            updates.customVoiceStripeFee = stripeFee;
            updates.customVoiceNetAmount = netAmount;
            updates.customVoicePayoutEstimatedAt = payoutEstimatedAt;
          }
        } else if (isSecondSongOnly) {
          updates.hasSecondSongAccess = true;
          updates.secondSongPaid = true;
          updates.secondSongPaymentId = String(paymentId);
          updates.secondSongPaidAt = nowIso;
          updates.secondSongPaidAmount = valorPago;
          if (isStripe) {
            updates.secondSongStripeFee = stripeFee;
            updates.secondSongNetAmount = netAmount;
            updates.secondSongPayoutEstimatedAt = payoutEstimatedAt;
          }
        } else {
          // C-09: paymentStatus só é escrito neste ramo — os add-ons isolados nunca o alteram.
          updates.paymentStatus = 'PAGAMENTO_APROVADO';
          updates.paymentId = String(paymentId);
          updates.paidAt = nowIso;
          updates.paidAmount = valorPago;
          updates.paidSku = sku || null;

          // Estratégia de 4 Músicas: 1ª geração paga + 2ª geração de bônus liberada
          updates.segundaGeracaoDisponivel = true;
          updates.segundaGeracaoUsada = false;
          updates.hasSecondSongAccess = true;

          if (isStripe) {
            updates.stripeFee = stripeFee;
            updates.netAmount = netAmount;
            updates.payoutEstimatedAt = payoutEstimatedAt;
          }

          const brindes = sku === 'impacto' ? brindesPorValorPago(valorPago) : { carta: false, video: false, retrospectiva: false };

          if (skuGrantsVideoAccess(sku) || brindes.video) {
            updates.hasVideoAccess = true;
            updates.videoAddonPaid = true;
            updates.videoPaidAt = nowIso;
          }

          if (skuGrantsCartaAccess(sku) || brindes.carta) {
            updates.hasCartaAccess = true;
            updates.cartaAddonPaid = true;
            updates.cartaPaidAt = nowIso;
          }
          if (skuGrantsRetrospectivaAccess(sku) || brindes.retrospectiva) {
            updates.hasRetrospectivaAccess = true;
            updates.retrospectivaAddonPaid = true;
            updates.retrospectivaPaidAt = nowIso;
          }
          if (skuGrantsCustomVoiceAccess(sku)) {
            updates.hasCustomVoiceAccess = true;
            updates.customVoiceAddonPaid = true;
            updates.customVoicePaidAt = nowIso;
          }
          // Pacote Família: gerações extras de música, consumidas por telefone (geracoesExtras.js).
          // Só grava quando ainda não existe, para um webhook repetido não "recarregar" o saldo.
          const extras = geracoesExtrasDoSku(sku);
          if (extras > 0 && !(Number(orderData?.geracoesExtras || orderData?.extras?.geracoesExtras) > 0)) {
            updates.geracoesExtras = extras;
            updates.geracoesExtrasPedidos = [];
          }
        }

        // Atribuição de recuperação de PIX abandonado:
        // Se este pedido recebeu mensagem automática da Meta Cloud API de recuperação, registra conversão
        const receivedRecovery = Boolean(
          orderData?.abandoned_pix_recovery_sent ||
          orderData?.extras?.abandoned_pix_recovery_sent
        );
        if (receivedRecovery && !orderData?.recovered_via_abandoned_pix && !orderData?.extras?.recovered_via_abandoned_pix) {
          updates.recovered_via_abandoned_pix = true;
          updates.recovered_via_abandoned_pix_at = nowIso;
          updates.recovered_via_abandoned_pix_amount = valorPago;
        }

        await updateOrder(orderId, updates, env);

        // Vídeo/retrospectiva pagos na música bônus valem também para a principal (10/12/2026).
        if (isVideoOnly || isRetroOnly) {
          const { liberarNoPrincipal } = await import('./addonCompartilhado.js');
          await liberarNoPrincipal(isVideoOnly ? 'video' : 'retrospectiva', { ...orderData, id: orderData.id || orderId }, env);
        }

        // Registra transação na tabela payments do Supabase
        try {
          const { mirrorPaymentToSupabase } = await import('./supabaseSync.js');

          let paymentKind = 'musica';
          if (isVideoOnly) paymentKind = 'video';
          else if (isCartaOnly) paymentKind = 'carta';
          else if (isPlaybackOnly) paymentKind = 'playback';
          else if (isRetroOnly) paymentKind = 'retrospectiva';
          else if (isKaraokeOnly) paymentKind = 'karaoke';
          else if (isVoiceOnly) paymentKind = 'voz';
          else if (isSecondSongOnly) paymentKind = 'segunda_musica';

          const confirmedAmount = Number(payment.transaction_amount) || getPriceForSku(sku) || 9.99;
          await mirrorPaymentToSupabase({
            orderId,
            kind: paymentKind,
            sku,
            txid: String(paymentId),
            amount: confirmedAmount,
            paidAt: nowIso
          }, env);
        } catch {}

        const grantedCartaViaCombo = skuGrantsCartaAccess(sku);
        txResult = { applied: true, sku, isVideoOnly, isPlaybackOnly, isCartaOnly, isRetroOnly, isKaraokeOnly, isVoiceOnly, isSecondSongOnly, grantedCartaViaCombo, orderData };
      }
    }
  } catch (err) {
    console.error('[payments] Falha ao aplicar aprovação:', err.message);
    return { applied: false, reason: 'update_failed' };
  } finally {
    activePaymentApprovals.delete(approvalLockKey);
  }

  if (txResult.applied) {
    // Efeitos depois da aprovação (CAPI, WhatsApp, arquivamento do áudio, playback...). Com
    // `opcoes.emSegundoPlano` (ctx.waitUntil da rota) eles rodam DEPOIS da resposta: a tela do
    // cliente libera na hora e, principalmente, o trabalho não morre se quem chamou desconectar
    // (Stripe tem timeout curto no webhook; o navegador pode trocar de página). Antes tudo rodava
    // dentro da requisição e o WhatsApp de pagamento chegava a ser cortado no meio.
    const efeitos = (async () => {
    // WhatsApp de pagamento aprovado sai PRIMEIRO: antes ele esperava Meta + TikTok + indicação
    // (várias leituras lentas do banco) e era o primeiro a ser cortado quando a requisição caía.
    // Sequencial de propósito, não em paralelo com o CAPI: as flags *Sending/*Sent dos dois ficam
    // em `extras`, que updateOrder grava com ler-e-escrever — em paralelo uma apagaria a outra.
    const ehCompraPrincipal = !txResult.isVideoOnly && !txResult.isPlaybackOnly && !txResult.isCartaOnly
      && !txResult.isRetroOnly && !txResult.isKaraokeOnly && !txResult.isVoiceOnly && !txResult.isSecondSongOnly;
    if (ehCompraPrincipal) {
      // Decisão do Narciso em 27/11/2026: sai NA HORA para todo pagamento (leva o botão "Receber
      // minhas músicas"). Envio único garantido em notifyPaymentApproved; o cron de
      // src/lib/avisosAtrasados.js fica só como nova tentativa se este envio falhar.
      try {
        await notifyPaymentApproved(orderId, txResult.orderData, {}, env);
      } catch (notifyErr) {
        console.warn('[payments] Falha ao notificar aprovação de pagamento via WhatsApp:', notifyErr?.message);
      }
    }
    // ── 1. Disparo prioritário de Conversões CAPI (Meta & TikTok) ──
    // Executado com prioridade máxima logo após a aprovação para que nenhuma operação demorada
    // posterior (como envio de WhatsApp ou upload de arquivos para o R2) impeça o envio do Purchase.
    const sentField = txResult.isVideoOnly ? 'metaVideoPurchaseSent' : txResult.isPlaybackOnly ? 'metaPlaybackPurchaseSent' : txResult.isCartaOnly ? 'metaCartaPurchaseSent' : txResult.isRetroOnly ? 'metaRetroPurchaseSent' : txResult.isKaraokeOnly ? 'metaKaraokePurchaseSent' : 'metaPurchaseSent';
    const sendingField = txResult.isVideoOnly ? 'metaVideoPurchaseSending' : txResult.isPlaybackOnly ? 'metaPlaybackPurchaseSending' : txResult.isCartaOnly ? 'metaCartaPurchaseSending' : txResult.isRetroOnly ? 'metaRetroPurchaseSending' : txResult.isKaraokeOnly ? 'metaKaraokePurchaseSending' : 'metaPurchaseSending';

    const ttSentField = txResult.isVideoOnly ? 'ttVideoPurchaseSent' : txResult.isPlaybackOnly ? 'ttPlaybackPurchaseSent' : txResult.isCartaOnly ? 'ttCartaPurchaseSent' : txResult.isRetroOnly ? 'ttRetroPurchaseSent' : txResult.isKaraokeOnly ? 'ttKaraokePurchaseSent' : 'ttPurchaseSent';
    const ttSendingField = txResult.isVideoOnly ? 'ttVideoPurchaseSending' : txResult.isPlaybackOnly ? 'ttPlaybackPurchaseSending' : txResult.isCartaOnly ? 'ttCartaPurchaseSending' : txResult.isRetroOnly ? 'ttRetroPurchaseSending' : txResult.isKaraokeOnly ? 'ttKaraokePurchaseSending' : 'ttPurchaseSending';

    try {
      const freshData = await getOrder(orderId, env);
      const orderForAttribution = freshData || txResult.orderData || {};

      const isMeta = isOrderFromMeta(orderForAttribution);
      const isTikTok = isOrderFromTikTok(orderForAttribution);

      const amountByTxid = txResult.orderData?.paymentIntentAmountByTxid || {};
      const amountForThisTxid = Number(amountByTxid[String(paymentId)]);
      const value = amountForThisTxid
        || Number(payment.transaction_amount)
        || getPriceForSku(txResult.sku)
        || Number(txResult.orderData?.expectedAmount);
      const contentName = txResult.isVideoOnly
        ? 'Vídeo Homenagem (Add-on)'
        : txResult.isPlaybackOnly ? 'Playback Instrumental (Add-on)'
        : txResult.isCartaOnly ? 'Carta Virtual (Add-on)'
        : txResult.isRetroOnly ? 'Retrospectiva (Add-on)' : 'Música Homenagem Personalizada';
      const productKey = txResult.isVideoOnly
        ? 'video'
        : txResult.isPlaybackOnly ? 'playback'
        : txResult.isCartaOnly ? 'carta'
        : txResult.isRetroOnly ? 'retro' : 'musica';
      const eventId = `purchase_${orderId}_${productKey}`;

      const isAddonPayment = Boolean(
        txResult.isVideoOnly ||
        txResult.isPlaybackOnly ||
        txResult.isCartaOnly ||
        txResult.isRetroOnly ||
        txResult.isKaraokeOnly ||
        txResult.isVoiceOnly ||
        txResult.isSecondSongOnly
      );

      // Metadados técnicos do cliente para Advanced Matching em Meta CAPI e TikTok Events API
      const effectiveClientIp = payment?.clientIp ||
        freshData?.clientIp ||
        freshData?.extras?.clientIp ||
        freshData?.extras?.ip ||
        txResult.orderData?.clientIp ||
        orderForAttribution?.clientIp ||
        orderForAttribution?.extras?.clientIp ||
        null;

      const effectiveClientUserAgent = payment?.clientUserAgent ||
        freshData?.clientUserAgent ||
        freshData?.extras?.clientUserAgent ||
        freshData?.extras?.userAgent ||
        txResult.orderData?.clientUserAgent ||
        orderForAttribution?.clientUserAgent ||
        orderForAttribution?.extras?.clientUserAgent ||
        null;

      const effectiveFbc = freshData?.fbc ||
        freshData?.extras?.fbc ||
        txResult.orderData?.fbc ||
        orderForAttribution?.fbc ||
        orderForAttribution?.extras?.fbc ||
        null;

      const effectiveFbp = freshData?.fbp ||
        freshData?.extras?.fbp ||
        txResult.orderData?.fbp ||
        orderForAttribution?.fbp ||
        orderForAttribution?.extras?.fbp ||
        null;

      const effectiveFbclid = freshData?.fbclid ||
        freshData?.extras?.fbclid ||
        txResult.orderData?.fbclid ||
        orderForAttribution?.fbclid ||
        orderForAttribution?.extras?.fbclid ||
        null;

      // Meta CAPI: Somente envia se o pedido veio de anúncio do Facebook/Instagram E for a compra principal (música)
      // Conforme diretriz do produtor: add-ons NUNCA devem contar como compras no Facebook para contar apenas novos clientes compradores
      if (isMeta && !isAddonPayment) {
        let shouldSendMeta = false;
        if (freshData) {
          if (!freshData[sentField] && !freshData[sendingField]) {
            await updateOrder(orderId, { [sendingField]: true }, env);
            shouldSendMeta = true;
          }
        }

        if (shouldSendMeta) {
          const sendResult = await sendMetaPurchaseEvent({
            orderId,
            value,
            contentName,
            eventId,
            customerPhone: txResult.orderData?.customerPhone || orderForAttribution?.customerPhone,
            customerEmail: txResult.orderData?.customerEmail || orderForAttribution?.customerEmail,
            clientIpAddress: effectiveClientIp,
            clientUserAgent: effectiveClientUserAgent,
            fbc: effectiveFbc,
            fbp: effectiveFbp,
            fbclid: effectiveFbclid,
          }, env);

          if (sendResult.sent) {
            await updateOrder(orderId, { [sentField]: true, [sendingField]: false }, env)
              .catch((e) => console.warn('[payments] Erro ao marcar Purchase enviado:', e.message));
          } else {
            await updateOrder(orderId, { [sendingField]: false }, env).catch((e) => console.warn(e.message));
            console.warn(`[payments] Falha ao enviar Purchase (Meta CAPI) — pedido ${orderId}:`, sendResult.reason);
          }
        }
      }

      // TikTok Events API: Somente envia se o pedido veio de anúncio do TikTok E for a compra principal (música)
      if (isTikTok && !isAddonPayment) {
        let shouldSendTikTok = false;
        if (freshData) {
          if (!freshData[ttSentField] && !freshData[ttSendingField]) {
            await updateOrder(orderId, { [ttSendingField]: true }, env);
            shouldSendTikTok = true;
          }
        }

        if (shouldSendTikTok) {
          try {
            const effectiveTtclid = orderForAttribution?.ttclid || orderForAttribution?.extras?.ttclid || null;
            const sendResult = await sendTikTokPurchaseEvent({
              orderId,
              value,
              contentName,
              sku: txResult.sku,
              eventId,
              customerPhone: txResult.orderData?.customerPhone || orderForAttribution?.customerPhone,
              customerEmail: txResult.orderData?.customerEmail || orderForAttribution?.customerEmail,
              ttclid: effectiveTtclid,
              ip: effectiveClientIp,
              userAgent: effectiveClientUserAgent,
            }, env);

            if (sendResult.sent) {
              await updateOrder(orderId, { [ttSentField]: true, [ttSendingField]: false }, env)
                .catch((e) => console.warn('[payments] Erro ao marcar TikTok Purchase enviado:', e.message));
            } else {
              await updateOrder(orderId, { [ttSendingField]: false }, env).catch((e) => console.warn(e.message));
            }
          } catch (e) {
            await updateOrder(orderId, { [ttSendingField]: false }, env).catch(() => {});
            console.warn('[payments] Erro ao enviar Purchase (TikTok Events API):', e?.message);
          }
        }
      }
    } catch (err) {
      console.warn('[payments] Erro ao enviar evento de Purchase pós-pagamento:', err.message);
    }

    if (!txResult.isVideoOnly && !txResult.isPlaybackOnly && !txResult.isCartaOnly && !txResult.isRetroOnly && !txResult.isKaraokeOnly && !txResult.isVoiceOnly && !txResult.isSecondSongOnly) {
      // Recompensa a indicação somente no primeiro pagamento principal confirmado.
      // Falha desta recompensa nunca pode desfazer nem bloquear a compra do cliente.
      if (txResult.orderData?.userId) {
        try {
          const { getSupabaseEdge } = await import('./supabase-edge.js');
          const supabase = getSupabaseEdge(env);
          await supabase?.rpc('reward_referral_for_order', {
            p_order_id: orderId,
            p_referee_user_id: txResult.orderData.userId,
          });
        } catch (referralError) {
          console.warn('[payments] Falha ao conceder crédito de indicação:', referralError.message);
        }
      }

      // Contador de vendas da vitrine da home (stats/_live)
      try {
        const { addSale } = await import('./liveStats.js');
        await addSale();
      } catch (err) {
        console.warn('[payments] Falha ao somar venda no contador da home:', err.message);
      }

      // Arquiva o áudio no R2 assim que a música é aprovada
      try {
        let deveArquivar = false;
        let filesParaArquivar = [];
        const freshData = await getOrder(orderId, env);
        if (freshData) {
          filesParaArquivar = Array.isArray(freshData.audioFiles) && freshData.audioFiles.length
            ? freshData.audioFiles
            : [freshData.audioUrl].filter(Boolean);
          if (filesParaArquivar.length > 0 && !freshData.audioArchivedAt && !freshData.audioArchiving) {
            await updateOrder(orderId, { audioArchiving: true }, env);
            deveArquivar = true;
          }
        }

        if (deveArquivar) {
          const r2Bucket = env?.nsmusic_media;
          const r2PublicUrl = env?.R2_PUBLIC_URL || process.env.R2_PUBLIC_URL;

          if (r2Bucket && r2PublicUrl) {
            const files = filesParaArquivar;
            const { archiveAudioFiles } = await import('./audioArchive.js');
            const { files: archived, anyFailure } = await archiveAudioFiles(orderId, files, { r2Bucket, r2PublicUrl });

            const nowIso = new Date().toISOString();
            const archivePayload = {
              audioFiles: archived,
              audioUrl: archived[0],
              audioArchiving: false,
              ...(anyFailure
                ? { audioArchiveFailedAt: nowIso }
                : { audioArchivedAt: nowIso, audioArchiveFailedAt: null }),
            };
            await updateOrder(orderId, archivePayload, env);
          } else {
            console.warn('[payments] Nem R2 nem Storage configurados — áudio não arquivado.');
            await updateOrder(orderId, { audioArchiving: false }, env).catch(() => {});
          }
        }
      } catch (err) {
        console.warn('[payments] Falha ao arquivar áudio:', err.message);
        await updateOrder(orderId, { audioArchiving: false }, env).catch(() => {});
      }
    }

    if (txResult.isPlaybackOnly) {
      try {
        const orderData = txResult.orderData || {};
        const chosenAudioId = orderData.playbackChosenAudioId;
        const faixas = Array.isArray(orderData.audioIds) ? orderData.audioIds : [];
        const arquivosFaixas = Array.isArray(orderData.audioFiles) ? orderData.audioFiles : [];
        let targetAudio = null;
        if (chosenAudioId && faixas.length > 0) {
          const idx = faixas.indexOf(chosenAudioId);
          if (idx !== -1 && arquivosFaixas[idx]) targetAudio = arquivosFaixas[idx];
        }
        if (!targetAudio) {
          targetAudio = orderData.audioUrl || arquivosFaixas[0] || orderData.secondAudioUrl || null;
        }

        const { segredo: vpsSecret } = resolverEndpointSeparacao(env);

        if (targetAudio && vpsSecret) {
          await updateOrder(orderId, {
            playbackStatus: 'GERANDO',
            playbackError: null,
            playbackStartedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }, env);

          // Espera o aceite da VPS: um fetch solto no Edge pode ser cortado e o pedido ficava
          // em GERANDO para sempre. Se a VPS não aceitar, volta para FAILED e o cliente vê o
          // botão de tentar de novo.
          const disparo = await dispararSeparacaoVps({ orderId, audioUrl: targetAudio, env });
          if (!disparo.ok) {
            console.warn(`[payments] Disparo de playback na VPS falhou (${disparo.motivo})`);
            await updateOrder(orderId, {
              playbackStatus: 'FAILED',
              playbackError: 'O servidor de áudio não respondeu. Tente novamente em instantes.',
              playbackFalhaMotivo: `disparo_pagamento_${disparo.motivo}`,
              playbackFalhaEm: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }, env);
          }
        } else {
          await updateOrder(orderId, {
            playbackStatus: 'AGUARDANDO_CONTATO',
            playbackRequesting: false,
            updatedAt: new Date().toISOString(),
          }, env);
        }
      } catch (err) {
        console.warn('[payments] Erro ao iniciar geração de playback:', err.message);
      }
    }

    if (txResult.isCartaOnly || txResult.grantedCartaViaCombo) {
      try {
        let shouldGenerate = false;
        const freshData = await getOrder(orderId, env);
        if (freshData) {
          if (!freshData.cartaTexto && !freshData.cartaGenerating) {
            await updateOrder(orderId, { cartaGenerating: true }, env);
            shouldGenerate = true;
          }
        }

        if (shouldGenerate) {
          const { generateCartaText } = await import('./carta.js');
          const resultado = await generateCartaText(txResult.orderData || {});
          if (resultado.ok) {
            await updateOrder(orderId, {
              cartaTexto: resultado.texto,
              cartaStatus: 'READY',
              cartaGeneratedAt: new Date().toISOString(),
              cartaGenerating: false,
            }, env);
          } else {
            console.warn(`[payments] Carta paga mas não gerada — pedido ${orderId}:`, resultado.error);
            await updateOrder(orderId, { cartaGenerating: false, cartaStatus: 'FAILED' }, env);
          }
        }
      } catch (err) {
        console.warn('[payments] Erro ao gerar a carta:', err.message);
        await updateOrder(orderId, { cartaGenerating: false }, env).catch(() => {});
      }
    }

    if (txResult.isKaraokeOnly) {
      try {
        const { numeroDoDono } = await import('./ownerPhone.js');
        const { sendWhatsAppTextMessage } = await import('./whatsapp.js');
        const freshData = await getOrder(orderId, env);
        const orderInfo = freshData || txResult.orderData || {};
        const numPedido = orderInfo.orderNumber || orderId;
        const nomeCliente = orderInfo.customerName || 'Cliente';
        const telCliente = orderInfo.customerPhone || 'Sem telefone';
        const homenageado = orderInfo.honoreeName || 'Homenageado';
        const estilo = orderInfo.musicStyle || 'Estilo não informado';
        const linkAdmin = `${DOMINIO_CANONICO}/admin/pedidos/${orderId}`;
        const linkEntrega = `${DOMINIO_CANONICO}/entrega?orderId=${orderId}`;

        const msgKaraoke = `🎤 *NOVO VÍDEO KARAOKÊ CONTRATADO!*\n\n`
          + `O cliente acabou de pagar pelo Karaokê e aguarda a sua produção manual.\n\n`
          + `📋 *Pedido:* ${numPedido}\n`
          + `👤 *Cliente:* ${nomeCliente} (${telCliente})\n`
          + `❤️ *Homenageado:* ${homenageado}\n`
          + `🎵 *Estilo:* ${estilo}\n\n`
          + `🔗 *Painel Admin:* ${linkAdmin}\n`
          + `🔗 *Página do Cliente:* ${linkEntrega}`;

        await sendWhatsAppTextMessage(numeroDoDono(env), msgKaraoke, env);
      } catch (errKaraokeNotif) {
        console.warn('[payments] Falha ao enviar WhatsApp para o dono sobre o Karaokê:', errKaraokeNotif.message);
      }

      try {
        const freshData = await getOrder(orderId, env);
        const hasMultiple = Array.isArray(freshData?.audioFiles) && freshData.audioFiles.length > 1;
        const hasChosen = Boolean(freshData?.karaokeChosenAudioUrl || (freshData?.karaokeChosenTrackIndex !== undefined && freshData?.karaokeChosenTrackIndex !== null));
        // Se houver múltiplas versões e o cliente ainda não escolheu, não auto-renderiza; deixa o cliente escolher na página de entrega!
        if (!hasMultiple || hasChosen) {
          const { triggerKaraokeRender } = await import('./karaoke.js');
          await triggerKaraokeRender(orderId, {}, env);
        }
      } catch (err) {
        console.warn('[payments] Erro ao iniciar geração de karaokê:', err.message);
      }
    }
    })();
    if (typeof opcoes.emSegundoPlano === 'function') {
      opcoes.emSegundoPlano(efeitos.catch((e) => console.warn('[payments] Falha nos efeitos pós-aprovação:', e?.message)));
    } else {
      await efeitos;
    }
  }

  const { orderData: _omit, ...publicResult } = txResult;
  return publicResult;
}

// Trava em memória no Edge isolate para evitar rajadas e reentrâncias (orderId -> timestamp)
const inMemoryNotifyLocks = new Map();

/**
 * Notifica o cliente via WhatsApp que o pagamento foi aprovado.
 * Implementa 3 camadas de trava para impedir múltiplos envios mesmo sob concorrência intensa:
 * 1. Trava em memória no runtime Edge.
 * 2. Trava distribuída na tabela config do Supabase.
 * 3. Atualização otimista de paymentWhatsappSent=true no pedido ANTES do envio de rede.
 */
export async function notifyPaymentApproved(orderRefOrId, orderData, opts = {}, env = {}) {
  const orderId = typeof orderRefOrId === 'string' ? orderRefOrId : orderRefOrId?.id;
  if (!orderId) return;

  // O envio de confirmação de pagamento via WhatsApp é ATIVO por padrão.
  // Pode ser desativado explicitamente configurando ENABLE_PAYMENT_WHATSAPP=false.
  const isPaymentWhatsappDisabled = env?.ENABLE_PAYMENT_WHATSAPP === 'false' || process.env.ENABLE_PAYMENT_WHATSAPP === 'false';
  if (isPaymentWhatsappDisabled && !opts.force) {
    console.log(`[payments] Notificação de pagamento aprovado via WhatsApp desativada por configuração (pedido ${orderId}).`);
    return { success: true, ignored: 'desativado_por_configuracao' };
  }

  const now = Date.now();
  const lastMemoryLock = inMemoryNotifyLocks.get(orderId);
  const debounceWindowMs = opts.force ? 15000 : 15 * 60 * 1000;
  if (lastMemoryLock && (now - lastMemoryLock < debounceWindowMs)) {
    console.log(`[payments] Notificação de pagamento aprovado enviada recentemente para ${orderId} (${now - lastMemoryLock}ms atrás). Ignorando duplicata.`);
    return;
  }

  // Trava na memória IMEDIATAMENTE (síncrona, antes de qualquer await)
  inMemoryNotifyLocks.set(orderId, now);

  const currentOrder = orderData || await getOrder(orderId, env);
  if (!currentOrder?.customerPhone) return;
  if (!opts.force && !currentOrder.whatsappRequested && !currentOrder.customerPhone) return;

  try {
    const freshData = await getOrder(orderId, env);
    if (!freshData) return;

    if (freshData.paymentWhatsappSent && !opts.force) {
      console.log(`[payments] Pedido ${orderId} já possui paymentWhatsappSent=true no banco. Ignorando envio duplicado.`);
      return;
    }

    if (freshData.paymentWhatsappSending && !opts.force) {
      console.log(`[payments] Pedido ${orderId} já está com paymentWhatsappSending=true. Ignorando envio concorrente.`);
      return;
    }

    // Reserva atômica (INSERT na config): webhook e polling juntos não mandam duas mensagens.
    // O reenvio manual do painel (force) não passa por aqui.
    const chaveEnvio = `envio_pagamento_${orderId}`;
    if (!opts.force) {
      const { reservarEnvioUnico } = await import('./envioUnico.js');
      if (!(await reservarEnvioUnico(chaveEnvio, env))) {
        console.log(`[payments] Envio do pagamento aprovado já reservado para ${orderId}. Ignorando envio concorrente.`);
        return;
      }
    }

    // Marca no banco que foi enviado / está enviando ANTES de chamar a API de envio externa (Optimistic lock)
    const nowIso = new Date().toISOString();
    await updateOrder(orderId, {
      paymentWhatsappSent: true,
      paymentWhatsappSentAt: nowIso,
      paymentWhatsappSending: true,
    }, env);

    const mergedData = { ...currentOrder, ...(freshData || {}) };
    const { sendPaymentApprovedTemplate, isVideoPurchased } = await import('@/lib/whatsapp');
    const deliveryUrl = resolveDeliveryUrl(orderId);
    const targetPhone = mergedData.whatsappSenderPhone || mergedData.customerPhone;

    console.log(`[payments] Enviando mensagem de pagamento aprovado para ${targetPhone} (pedido #${orderId})...`);
    const sendResult = await sendPaymentApprovedTemplate(targetPhone, {
      customerName: mergedData.customerName,
      honoreeName: mergedData.honoreeName,
      deliveryUrl,
      audioUrls: (mergedData.audioFiles?.length ? mergedData.audioFiles : [mergedData.audioUrl]).filter(Boolean),
      hasVideoAccess: isVideoPurchased(mergedData),
      orderData: { ...mergedData, id: orderId },
    }, env);

    // Finaliza a flag de sending
    await updateOrder(orderId, {
      paymentWhatsappSending: false,
    }, env).catch(() => {});

    const envio = await import('./envioUnico.js');
    if (sendResult?.success && !sendResult?.ignored) {
      if (!opts.force) await envio.confirmarEnvioUnico(chaveEnvio, env);
      console.log(`[payments] ✅ Mensagem de pagamento aprovado enviada com sucesso (pedido #${orderId})`);
    } else {
      // Não saiu: desfaz a marca otimista e libera a reserva para o cron (avisosAtrasados) tentar de novo.
      await updateOrder(orderId, { paymentWhatsappSent: false, paymentWhatsappSentAt: null }, env).catch(() => {});
      if (!opts.force) await envio.liberarEnvioUnico(chaveEnvio, env);
      console.warn(`[payments] ⚠️ Mensagem de pagamento aprovado não saiu — pedido ${orderId}:`, sendResult?.ignored || sendResult?.error);
    }
  } catch (err) {
    console.error('[payments] Erro geral no envio de WhatsApp:', err.message);
    await updateOrder(orderId, { paymentWhatsappSending: false, paymentWhatsappSent: false }, env).catch(() => {});
    if (!opts.force) {
      const { liberarEnvioUnico } = await import('./envioUnico.js');
      await liberarEnvioUnico(`envio_pagamento_${orderId}`, env);
    }
  }
}

async function revokeApproval(orderRefOrId, paymentId, status, env = {}) {
  const orderId = typeof orderRefOrId === 'string' ? orderRefOrId : orderRefOrId?.id;
  try {
    const orderData = await getOrder(orderId, env);
    if (!orderData) return { applied: false, reason: 'order_not_found', status };

    const updates = { updatedAt: new Date().toISOString() };
    let revoked = false;
    if (String(orderData.videoPaymentId || '') === String(paymentId)) {
      updates.hasVideoAccess = false;
      updates.videoAddonPaid = false;
      revoked = true;
    } else if (String(orderData.playbackPaymentId || '') === String(paymentId)) {
      updates.hasPlaybackAccess = false;
      updates.playbackAddonPaid = false;
      revoked = true;
    } else if (String(orderData.cartaPaymentId || '') === String(paymentId)) {
      updates.hasCartaAccess = false;
      updates.cartaAddonPaid = false;
      revoked = true;
    } else if (String(orderData.retrospectivaPaymentId || '') === String(paymentId)) {
      updates.hasRetrospectivaAccess = false;
      updates.retrospectivaAddonPaid = false;
      revoked = true;
    } else if (String(orderData.paymentId || '') === String(paymentId)) {
      updates.paymentStatus = 'AGUARDANDO_PAGAMENTO';
      revoked = true;

      const skuByTxid = orderData.paymentIntentSkuByTxid || {};
      const skuDaCobranca = skuByTxid[String(paymentId)] || orderData.paymentIntentSku || '';
      if (skuGrantsVideoAccess(skuDaCobranca)) {
        updates.hasVideoAccess = false;
        updates.videoAddonPaid = false;
      }
      if (skuGrantsCartaAccess(skuDaCobranca)) {
        updates.hasCartaAccess = false;
        updates.cartaAddonPaid = false;
      }
      if (skuGrantsRetrospectivaAccess(skuDaCobranca)) {
        updates.hasRetrospectivaAccess = false;
        updates.retrospectivaAddonPaid = false;
      }
    }

    if (revoked) await updateOrder(orderId, updates, env);
    // Estorno do vídeo/retrospectiva comprado no bônus: o principal perde o que ganhou dele.
    if (revoked && (updates.hasVideoAccess === false || updates.hasRetrospectivaAccess === false)) {
      const { revogarNoPrincipal } = await import('./addonCompartilhado.js');
      const bonus = { ...orderData, id: orderData.id || orderId };
      if (updates.hasVideoAccess === false) await revogarNoPrincipal('video', bonus, env);
      if (updates.hasRetrospectivaAccess === false) await revogarNoPrincipal('retrospectiva', bonus, env);
    }
    return { applied: revoked, revoked, status };
  } catch (err) {
    console.error('[payments] Falha ao revogar aprovação:', err.message);
    return { applied: false, reason: 'update_failed' };
  }
}

export { hasOrderGeneratedPix } from './pixCheckout.js';

