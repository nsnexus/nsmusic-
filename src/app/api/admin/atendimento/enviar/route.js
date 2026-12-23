import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { getOrder } from '@/lib/supabaseDb';
import { mapSupabaseOrderToFirestore } from '@/lib/supabaseSync';
import { carregarAdm, enviarMusicasPeloPainel, pedidosPagosComAudio } from '@/lib/whatsappAdm';
import { whatsappDoCliente, totalDeFaixas } from '@/lib/atendimentoApp';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// App de atendimento: "Mandar pro cliente" → o número ADM manda as músicas do pedido (MP3 + áudio)
// para o WhatsApp do cliente. Responde na hora e termina o envio em segundo plano.
export async function POST(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;

  const body = await req.json().catch(() => null);
  const orderId = String(body?.orderId || '').trim();
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(orderId)) {
    return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  }

  try {
    const pedido = await getOrder(orderId, env);
    if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });

    const destino = whatsappDoCliente(pedido.customerPhone);
    if (!destino) {
      return NextResponse.json({ error: 'Este pedido não tem um celular válido. Mande pelo seu WhatsApp (botão Compartilhar).' }, { status: 422 });
    }

    const supabase = getSupabaseEdge(env);
    const refs = [pedido.id, pedido.orderNumber].filter((r) => r && /^[A-Za-z0-9_-]+$/.test(String(r)));
    let filhos = [];
    if (supabase && refs.length > 0) {
      let qFilhos = supabase.from('orders')
        .select('id,order_number,customer_name,customer_phone,honoree_name,payment_status,production_status,audio_url,audio_files,extras')
        .is('deleted_at', null)
        .in('extras->>parentOrderId', refs);
      if (pedido.createdAt) qFilhos = qFilhos.gte('created_at', pedido.createdAt);
      const r = await qFilhos.limit(10);
      if (!r.error && Array.isArray(r.data)) filhos = r.data.map(mapSupabaseOrderToFirestore).filter(Boolean);
    }
    const pedidos = [pedido, ...filhos];

    const pagos = pedidosPagosComAudio(pedidos);
    if (pagos.length === 0) {
      const motivo = totalDeFaixas(pedido) === 0 ? 'Este pedido ainda não tem música.' : 'Este pedido não está pago.';
      return NextResponse.json({ error: motivo }, { status: 409 });
    }

    const ctx = await carregarAdm(env);
    if (!ctx.evolution) {
      return NextResponse.json({ error: 'O WhatsApp ADM não está configurado. Use o botão Compartilhar.' }, { status: 422 });
    }

    const arquivos = pagos.reduce((n, p) => n + totalDeFaixas(p), 0);
    const trabalho = enviarMusicasPeloPainel(ctx, destino, pedidos);
    let cfCtx = null;
    try {
      cfCtx = getRequestContext()?.ctx || null;
    } catch (e) {
      // Fora da Cloudflare (dev/testes): espera o envio terminar.
    }
    if (cfCtx?.waitUntil) {
      cfCtx.waitUntil(trabalho);
      return NextResponse.json({ ok: true, enviando: true, musicas: arquivos, canal: ctx.evolution.tipo === 'cloud' ? 'oficial' : 'evolution' });
    }
    const r = await trabalho;
    return NextResponse.json({ ok: r.enviados > 0, enviando: false, musicas: arquivos, enviados: r.enviados });
  } catch (err) {
    console.error('[admin/atendimento/enviar] Erro:', err?.message);
    return NextResponse.json({ error: 'Não consegui mandar agora. Tente de novo.' }, { status: 500 });
  }
}
