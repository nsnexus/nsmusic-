// Página de entrega do pedido. O conteúdo é client-side (EntregaView); aqui no servidor só montamos
// a prévia do link (WhatsApp/redes) com o número do pedido e o aviso de não compartilhar com o
// homenageado — antes aparecia a propaganda genérica do site (13/12/2026).
import { getRequestContext } from '@cloudflare/next-on-pages';
import { getOrder } from '@/lib/supabaseDb';
import { buildEntregaMetadata, idBuscavel } from '@/lib/entregaMetadata';
import EntregaCliente from './EntregaCliente';

export const runtime = 'edge';

export async function generateMetadata({ searchParams }) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) { /* fora do runtime da Cloudflare */ }

  const orderId = idBuscavel(searchParams?.orderId || searchParams?.id);
  let order = null;
  if (orderId) {
    try {
      order = await getOrder(orderId, env);
    } catch (err) {
      console.warn('[entrega/metadata] Falha ao buscar pedido para a prévia do link:', err?.message);
    }
  }
  return buildEntregaMetadata(order, env);
}

export default function EntregaPage() {
  return <EntregaCliente />;
}
