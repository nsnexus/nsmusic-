import { SITE_URL, resolverSiteUrl } from './siteUrl.js';

// Prévia do link do PEDIDO (/entrega?orderId=…) no WhatsApp: antes mostrava a propaganda do site
// ("Música Personalizada com IA por R$ 9,99"), e o cliente às vezes mandava esse link para o
// homenageado. Agora diz de quem é o pedido e avisa para não compartilhar (13/12/2026).
export const AVISO_LINK_DO_PEDIDO = 'Este é o link do SEU pedido: aqui você ouve e baixa as músicas e cria o vídeo, a carta e a retrospectiva. ⚠️ Não mande este link para o homenageado: para presentear, use o link de homenagem que está dentro da página.';

function primeiroNome(nome) {
  return String(nome || '').trim().split(/\s+/)[0] || '';
}

export function buildEntregaMetadata(order = null, env = {}) {
  const baseUrl = resolverSiteUrl(env?.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_SITE_URL) || SITE_URL;
  const numero = order?.orderNumber ? String(order.orderNumber).trim() : '';
  const cliente = primeiroNome(order?.customerName);
  const title = numero
    ? `🎵 Pedido ${numero}${cliente ? ` · ${cliente}` : ''}`
    : '🎵 Seu pedido NS Music';
  const description = AVISO_LINK_DO_PEDIDO;
  const imagem = { url: `${baseUrl}/logo.png`, width: 512, height: 512, alt: 'NS Music' };
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, type: 'website', siteName: 'NS Music', locale: 'pt_BR', images: [imagem] },
    twitter: { card: 'summary', title, description, images: [imagem.url] },
  };
}
