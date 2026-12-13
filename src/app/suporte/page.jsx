import { getRequestContext } from '@cloudflare/next-on-pages';
import ChatSuporte from '@/components/suporte/ChatSuporte';
import { getOrder } from '@/lib/supabaseDb';
import { buildSuporteMetadata, idBuscavel } from '@/lib/entregaMetadata';

// /suporte: chat de suporte com cara de WhatsApp (ideia do dono do estúdio, 25/11/2026). Antes este
// endereço só redirecionava para o WhatsApp — esse redirect continua em /suporte/whatsapp.
//
// Aceita ?pedido=<id do pedido> (também ?id= e ?orderId=). Número "NS-…" não identifica sozinho
// (é adivinhável): nesse caso o chat pede o WhatsApp do cliente.

// Lê searchParams no servidor → rota dinâmica → precisa do Edge no build da Cloudflare.
export const runtime = 'edge';

// Prévia do link no WhatsApp: "💬 Suporte do pedido NS-… · Nome" e o que o suporte resolve
// (13/12/2026). Só busca o pedido pelo id interno (o número NS-… é adivinhável).
export async function generateMetadata({ searchParams }) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) { /* fora do runtime da Cloudflare */ }
  const bruto = searchParams?.pedido || searchParams?.id || searchParams?.orderId || '';
  const id = idBuscavel(Array.isArray(bruto) ? bruto[0] : bruto);
  let order = null;
  if (id) {
    try {
      order = await getOrder(id, env);
    } catch (err) {
      console.warn('[suporte/metadata] Falha ao buscar pedido para a prévia do link:', err?.message);
    }
  }
  return buildSuporteMetadata(order, env);
}

export default function SuportePage({ searchParams }) {
  const bruto = searchParams?.pedido || searchParams?.id || searchParams?.orderId || '';
  const pedido = Array.isArray(bruto) ? bruto[0] : String(bruto || '');
  return <ChatSuporte pedidoInicial={pedido.slice(0, 64)} />;
}
