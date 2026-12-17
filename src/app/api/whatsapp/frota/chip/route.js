import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { getOrder } from '@/lib/supabaseDb';
import { getEvolutionConfig } from '@/lib/whatsapp';
import { chipDoCliente } from '@/lib/frotaWhatsapp';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Botão "Receber pelo WhatsApp" da página do pedido: diz para qual chip da frota o cliente deve
// escrever. O cliente chamar primeiro é o que protege o chip de banimento (ver frotaWhatsapp.js).
// Devolve só o número do chip — nada do pedido.
export async function GET(req) {
  let env = {};
  try {
    const rc = getRequestContext();
    if (rc?.env) env = rc.env;
  } catch (e) {
    // Fora do runtime da Cloudflare (dev local): segue com process.env.
  }

  const pedidoId = String(new URL(req.url).searchParams.get('pedido') || '').trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(pedidoId)) {
    return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  }

  try {
    const pedido = await getOrder(pedidoId, env);
    if (!pedido?.customerPhone) return NextResponse.json({ disponivel: false });
    const evoBase = await getEvolutionConfig(env);
    const chip = await chipDoCliente(env, pedido.customerPhone, { evoBase });
    if (!chip?.numero) return NextResponse.json({ disponivel: false });
    const codigo = pedido.orderNumber || pedido.id;
    const texto = `Oi! Quero receber minha música 🎵 (pedido ${codigo})`;
    return NextResponse.json({ disponivel: true, url: `https://wa.me/${chip.numero}?text=${encodeURIComponent(texto)}` });
  } catch (err) {
    console.warn('[frota/chip] Falha ao escolher o chip:', err?.message);
    return NextResponse.json({ disponivel: false });
  }
}
