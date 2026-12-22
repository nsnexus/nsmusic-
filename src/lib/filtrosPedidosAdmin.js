// Filtros da lista de pedidos do painel, aplicados NO BANCO (21/12/2026).
//
// Antes "Pago", "Em produção", vídeo etc. filtravam só os pedidos já baixados: com milhares por dia, a
// lista mostrava uma fração. Aqui o banco devolve um conjunto que contém tudo o que o filtro pede; a
// tela ainda confere com as regras exatas (admin/page.jsx:getFilteredOrders), então, na dúvida, o
// filtro daqui traz a mais, nunca a menos.

const INICIAIS = ['ETAPA_1', 'ETAPA_2', 'ETAPA_3', 'ETAPA_4', 'RASCUNHO'];
// mapSupabaseOrderToFirestore mostra estes como AUDIO_GERADO quando o pedido já tem áudio.
const VIRAM_AUDIO = ['LETRA_GERADA', 'LETRA_CRIADA', 'LETRA_APROVADA', 'EM_PRODUCAO', 'GERANDO_AUDIO', ...INICIAIS];
const PRODUCAO = new Set([...VIRAM_AUDIO, 'AUDIO_GERADO', 'VERSOES_EM_PRODUCAO', 'FINALIZADO', 'ENTREGUE']);
const PROVEDORES = new Set(['suno_local', 'kie', 'unifically', 'salpx']);
const PIX_GERADO = ['pixGeneratedAt', 'pixRequestedAt', 'pixCopiedAt', 'paymentIntentId', 'pixTxid', 'txid']
  .map((c) => `extras->>${c}.not.is.null`);
const PAGOS = ['PAGO', 'PAGAMENTO_APROVADO'];
const IDS_CARTAO = ['paymentId', 'videoPaymentId', 'cartaPaymentId', 'playbackPaymentId', 'retrospectivaPaymentId',
  'karaokePaymentId', 'customVoicePaymentId', 'secondSongPaymentId', 'paymentIntentId'];
const EUA = ['order_number.ilike.US-*', 'extras->>country.eq.US', 'extras->>currency.in.(USD,usd)', 'extras->us->>market.eq.US', 'extras->>usPackageSku.not.is.null'];

export function aplicarFiltrosDoPainel(q, { producao = 'ALL', provedor = 'ALL', aba = 'ALL', tipo = 'ALL', pais = 'ALL', buscando = false } = {}) {
  if (producao === 'ALL') {
    // A lista padrão esconde quem parou antes da letra (na busca aparece tudo).
    if (!buscando) q = q.or([`production_status.not.in.(${INICIAIS.join(',')})`, 'lyrics.not.is.null', 'audio_url.not.is.null', `payment_status.in.(${PAGOS.join(',')})`, ...PIX_GERADO].join(','));
  } else if (producao === 'AUDIO_GERADO') {
    q = q.or(`production_status.eq.AUDIO_GERADO,and(audio_url.not.is.null,production_status.in.(${VIRAM_AUDIO.join(',')}))`);
  } else if (PRODUCAO.has(producao)) {
    q = q.eq('production_status', producao);
  }

  if (PROVEDORES.has(provedor)) q = q.eq('suno_provider', provedor);

  if (aba === 'NEW') q = q.eq('payment_status', 'PAGAMENTO_APROVADO').eq('production_status', 'LETRA_APROVADA');
  else if (aba === 'PRODUCTION') q = q.in('production_status', ['EM_PRODUCAO', 'VERSOES_EM_PRODUCAO']);
  else if (aba === 'FINISHED') q = q.in('production_status', ['FINALIZADO', 'ENTREGUE']);

  if (tipo === 'VIDEO') q = q.filter('extras->>videoAddonPaid', 'eq', 'true');
  else if (tipo === 'MUSIC') q = q.or('extras->>videoAddonPaid.is.null,extras->>videoAddonPaid.neq.true');
  else if (tipo === 'PIX') q = q.or(`payment_status.in.(${PAGOS.join(',')}),paid_at.not.is.null,extras->>videoAddonPaid.eq.true`);
  else if (tipo === 'PIX_COPIADO') q = q.neq('payment_status', 'PAGO').neq('payment_status', 'PAGAMENTO_APROVADO').or(PIX_GERADO.join(','));
  else if (tipo === 'CARD') {
    q = q.or([
      ...IDS_CARTAO.flatMap((c) => [`extras->>${c}.like.cs_*`, `extras->>${c}.like.pi_*`]),
      'extras->>paymentMethod.in.(credit_card,stripe)', 'extras->>paymentGateway.eq.stripe', 'extras->>stripeSessionId.not.is.null', ...EUA,
    ].join(','));
  }

  if (pais === 'US') q = q.or(EUA.join(','));
  return q;
}

const ORDENS = { createdAt_desc: ['created_at', false], createdAt_asc: ['created_at', true], paidAt_desc: ['paid_at', false], paidAt_asc: ['paid_at', true] };

/** Pedido sem pagamento vai para o fim quando a ordem é por data de pagamento. */
export function aplicarOrdem(q, ordem) {
  const [coluna, ascending] = ORDENS[ordem] || ORDENS.createdAt_desc;
  q = q.order(coluna, { ascending, nullsLast: coluna === 'paid_at' });
  return coluna === 'paid_at' ? q.order('created_at', { ascending: false }) : q;
}
