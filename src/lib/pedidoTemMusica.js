// O pedido já tem música (pronta ou sendo gerada)?
//
// Usado para não cobrar pela música de um pedido que nunca chegou a gerar (14/12/2026: cliente logado
// abriu um pedido pela metade, pagou o Pacote Família nele e a música estava em outro pedido).
// Música "sendo gerada" (sunoTaskId/sunoRequestedAt) conta como tendo: o cliente pode pagar enquanto
// espera.

const STATUS_COM_MUSICA = ['AUDIO_GERADO', 'CONCLUIDO', 'FINALIZADO', 'ENTREGUE'];

export function pedidoTemMusica(pedido) {
  if (!pedido) return false;
  const x = pedido.extras || {};
  return Boolean(
    pedido.audioUrl || x.audioUrl
    || (Array.isArray(pedido.audioFiles) && pedido.audioFiles.length)
    || (Array.isArray(x.audioFiles) && x.audioFiles.length)
    || STATUS_COM_MUSICA.includes(pedido.productionStatus)
    || pedido.sunoTaskId || x.sunoTaskId
    || pedido.sunoRequestedAt || x.sunoRequestedAt,
  );
}

export function estaPago(pedido) {
  return pedido?.paymentStatus === 'PAGAMENTO_APROVADO' || pedido?.paymentStatus === 'PAGO';
}

// A voz clonada é paga ANTES de gravar a voz e gerar a música (o pagamento libera o convite para
// gravar), então esse pacote não pode exigir música pronta.
export function cobrancaExigeMusica(sku, pedido) {
  if (sku === 'combo_voz') return false;
  if (pedido?.isCustomVoice || pedido?.customVoiceId || pedido?.extras?.isCustomVoice) return false;
  return true;
}

export const ERRO_SEM_MUSICA = 'Sua música ainda não foi criada neste pedido. Termine a criação em "Criar música" e pague depois de ouvir a prévia.';
