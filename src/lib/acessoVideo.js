// Quem pode salvar o Vídeo Homenagem (rota /api/video/upload). A tela de entrega libera o editor
// por mais caminhos do que a rota aceitava — ex.: pedido que já tinha vídeo (refazer), 2ª música
// de um pedido com vídeo pago, combo pago identificado só pelo SKU. O cliente montava o vídeo
// inteiro e a rota recusava no fim com 403 (02/12/2026). Aqui ficam os mesmos caminhos, todos
// apoiados em dado gravado pelo servidor, nunca em escolha feita no navegador (wantsVideo /
// selectedPackage). O videoUrl pode ser escrito pelo cliente (client-update), então "já tem vídeo"
// só vale se o arquivo existir de verdade no R2, na pasta videos/<id do pedido>/ — e só esta rota,
// que exige acesso, grava ali.

const PAGO = new Set(['PAGO', 'PAGAMENTO_APROVADO']);
const SKUS_COM_VIDEO = new Set(['combo', 'combo_especial', 'video_addon']);

function proprio(o) {
  if (!o) return false;
  const x = o.extras || {};
  if (o.hasVideoAccess || o.videoAddonPaid || x.hasVideoAccess || x.videoAddonPaid) return true;
  if (o.package === 'combo' || o.package === 'combo_especial') return true;
  const sku = o.paidSku || x.paidSku || o.paymentIntentSku || x.paymentIntentSku;
  return PAGO.has(o.paymentStatus) && SKUS_COM_VIDEO.has(sku);
}

/** @param {object} pedido  @param {object|null} [pai] pedido original, quando `pedido` é a 2ª música */
export function temAcessoVideo(pedido, pai = null) {
  return proprio(pedido) || proprio(pai);
}

/**
 * Pedido que já tem um vídeo salvo por esta rota (refazer o vídeo não pode ser bloqueado).
 * Confere no R2 que o arquivo existe em videos/<id>/, em vez de confiar no videoUrl do pedido.
 */
export async function jaTemVideoSalvo(pedido, bucket, publicBaseUrl) {
  const url = String(pedido?.videoUrl || pedido?.extras?.videoUrl || '');
  const base = String(publicBaseUrl || '').replace(/\/$/, '');
  if (!url || !base || !bucket?.head || !url.startsWith(`${base}/`)) return false;
  const chave = url.slice(base.length + 1).split('?')[0];
  if (!chave.startsWith(`videos/${pedido.id}/`) || chave.includes('..')) return false;
  try {
    return Boolean(await bucket.head(chave));
  } catch {
    return false;
  }
}
