import { SITE_URL, resolverSiteUrl } from './siteUrl.js';

// Prévia dos links do PEDIDO (/entrega?orderId=…) e do SUPORTE (/suporte?pedido=…) no WhatsApp:
// antes mostravam a propaganda do site ("Música Personalizada com IA por R$ 9,99"), e o cliente às
// vezes mandava o link do pedido para o homenageado. Agora dizem de quem é o pedido e para que
// serve o link (13/12/2026).
export const AVISO_LINK_DO_PEDIDO = 'Este é o link do SEU pedido: aqui você ouve e baixa as músicas e cria o vídeo, a carta e a retrospectiva. ⚠️ Não mande este link para o homenageado: para presentear, use o link de homenagem que está dentro da página.';

export const DESCRICAO_LINK_SUPORTE = 'Atendimento do seu pedido, a qualquer hora: ajuste de letra ou ritmo, ajuda para baixar as músicas, música nova e pagamento. É só tocar e conversar. 💬';

// Número "NS-…" é adivinhável: a prévia só busca o pedido (e mostra o nome) pelo id interno.
export function idBuscavel(id) {
  const v = String(id || '').trim();
  return /^[A-Za-z0-9_-]{4,80}$/.test(v) && !/^NS-/i.test(v) ? v : '';
}

function primeiroNome(nome) {
  return String(nome || '').trim().split(/\s+/)[0] || '';
}

function baseDoSite(env) {
  return resolverSiteUrl(env?.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_SITE_URL) || SITE_URL;
}

function metadados(title, description, env) {
  const imagem = { url: `${baseDoSite(env)}/logo.png`, width: 512, height: 512, alt: 'NS Music' };
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, type: 'website', siteName: 'NS Music', locale: 'pt_BR', images: [imagem] },
    twitter: { card: 'summary', title, description, images: [imagem.url] },
  };
}

function rotulo(order) {
  const numero = order?.orderNumber ? String(order.orderNumber).trim() : '';
  const cliente = primeiroNome(order?.customerName);
  return numero ? `${numero}${cliente ? ` · ${cliente}` : ''}` : '';
}

export function buildEntregaMetadata(order = null, env = {}) {
  const r = rotulo(order);
  return metadados(r ? `🎵 Pedido ${r}` : '🎵 Seu pedido NS Music', AVISO_LINK_DO_PEDIDO, env);
}

/** Prévia do link do suporte (/suporte?pedido=…). */
export function buildSuporteMetadata(order = null, env = {}) {
  const r = rotulo(order);
  return metadados(r ? `💬 Suporte do pedido ${r}` : '💬 Suporte NS Music', DESCRICAO_LINK_SUPORTE, env);
}
