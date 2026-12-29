// Liberação manual do Pacote Família pelo painel: o cliente pagou por fora (Pix direto, dinheiro) e
// não existe cobrança na Efí/Stripe para applyPaymentApproval confirmar. Regra pura, sem banco: quem
// decide que o dinheiro entrou é o admin autenticado (api/admin/liberar-familia).

import { getPriceForSku, geracoesExtrasDoSku } from './pricing.js';
import { totalGeracoesExtras, pedidoEhGeracaoExtra } from './geracoesExtrasRegras.js';
import { pedidoEhPago, pedidoEhBonus } from './bonusAutomatico.js';

const SKU = 'combo_familia';

const ler = (o, campo) => o?.[campo] ?? o?.extras?.[campo];

// Extras comprados à parte já entram sozinhos no faturamento (ver dashboardAgregados.js).
const ADDONS = [
  ['videoPaymentId', 'videoPaidAmount', 'video_addon'],
  ['cartaPaymentId', 'cartaPaidAmount', 'carta_addon'],
  ['retrospectivaPaymentId', 'retrospectivaPaidAmount', 'retrospectiva_addon'],
  ['playbackPaymentId', 'playbackPaidAmount', 'playback_addon'],
  ['karaokePaymentId', 'karaokePaidAmount', 'karaoke_addon'],
  ['customVoicePaymentId', 'customVoicePaidAmount', 'custom_voice_addon'],
];

function pagoEmAddons(pedido) {
  return ADDONS.reduce((soma, [id, valor, sku]) => (
    ler(pedido, id) ? soma + (Number(ler(pedido, valor)) || getPriceForSku(sku) || 0) : soma
  ), 0);
}

/** Por que este pedido não pode receber o pacote (texto para o painel), ou null se pode. */
export function motivoParaNaoLiberar(pedido) {
  if (totalGeracoesExtras(pedido) > 0) return 'Este pedido já tem o Pacote Família.';
  if (pedidoEhGeracaoExtra(pedido)) return 'Este pedido é uma música extra de um Pacote Família. Libere no pedido principal.';
  if (pedidoEhBonus(pedido)) return 'Este pedido é uma música bônus. Libere no pedido principal.';
  // As 10 músicas extras são achadas pelo WhatsApp da compra (geracoesExtras.js).
  if (String(pedido?.customerPhone || '').replace(/\D/g, '').length < 10) {
    return 'Coloque o WhatsApp do cliente no pedido antes: é por ele que as músicas extras são liberadas.';
  }
  return null;
}

/** Campos que transformam o pedido em Pacote Família. `valorTotal` = tudo que o cliente pagou. */
export function camposDoPacoteFamilia(pedido, valorTotal, agoraIso) {
  const campos = {
    paymentStatus: 'PAGAMENTO_APROVADO',
    paidSku: SKU,
    paidAmount: Math.round(Math.max(0, valorTotal - pagoEmAddons(pedido)) * 100) / 100,
    geracoesExtras: geracoesExtrasDoSku(SKU),
    geracoesExtrasPedidos: [],
    familiaLiberadaManualEm: agoraIso,
  };
  if (!ler(pedido, 'paidAt')) campos.paidAt = agoraIso;

  // Quem já era pago pode já ter usado a bônus: não devolver.
  if (!pedidoEhPago(pedido)) {
    campos.segundaGeracaoDisponivel = true;
    campos.segundaGeracaoUsada = false;
    campos.hasSecondSongAccess = true;
  }

  for (const [acesso, pago, data] of [
    ['hasVideoAccess', 'videoAddonPaid', 'videoPaidAt'],
    ['hasCartaAccess', 'cartaAddonPaid', 'cartaPaidAt'],
    ['hasRetrospectivaAccess', 'retrospectivaAddonPaid', 'retrospectivaPaidAt'],
  ]) {
    campos[acesso] = true;
    campos[pago] = true;
    if (!ler(pedido, data)) campos[data] = agoraIso;
  }
  return campos;
}
