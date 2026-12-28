import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { readEnvValue } from '@/lib/envValue';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

/**
 * Renovação da voz pelo próprio cliente (21/12/2026). A voz expirou na Kie: ele só lê uma frase
 * nova na página /voz/gravar/<token> (o Voice ID não muda) e a música com a voz dele é gerada para
 * ESTE pedido quando a voz volta (src/app/api/voice/invite/[token]/route.js).
 *
 * Só para pedido com o add-on de voz pago, e só para a voz salva no telefone do próprio pedido. A
 * Kie confere se quem lê a frase tem a mesma voz — outra pessoa não consegue renovar.
 */
export async function POST(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) { /* fora do Cloudflare */ }

  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 }); }
  const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : '';
  if (!orderId || orderId.length > 64) return NextResponse.json({ error: 'Informe o pedido.' }, { status: 400 });

  try {
    const { getOrder, updateOrder } = await import('@/lib/supabaseDb');
    const order = await getOrder(orderId, env);
    if (!order) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
    const { temAcessoVoz, temVozPropria } = await import('@/lib/acessoVoz');
    const vinculadoId = order.parentOrderId || order.secondGenerationOrderId || order.segundaGeracaoOrderId;
    const vinculado = vinculadoId && !temVozPropria(order) ? await getOrder(vinculadoId, env).catch(() => null) : null;
    const pago = await temAcessoVoz(order, vinculado, env);
    if (!pago) return NextResponse.json({ error: 'A música com a sua voz ainda não foi liberada neste pedido.' }, { status: 403 });

    const { findCustomerVoice } = await import('@/lib/customerVoices');
    const voz = await findCustomerVoice(order.customerPhone || '', env);
    if (!voz?.voiceId) return NextResponse.json({ error: 'Não achamos uma voz salva neste número.' }, { status: 404 });

    const kieKey = readEnvValue(env, 'KIE_API_KEY');
    if (!kieKey) return NextResponse.json({ error: 'KIE_API_KEY não configurada.' }, { status: 500 });
    const { checarVozDisponivel } = await import('@/lib/kieVoiceApi');
    const estado = await checarVozDisponivel(String(voz.voiceId), kieKey);
    if (estado.disponivel === true) return NextResponse.json({ ok: true, ativa: true });

    // Reaproveita o link de renovação deste pedido, se ainda estiver valendo.
    const { createVoiceInvite, getVoiceInvite } = await import('@/lib/voiceInvites');
    const anterior = order.extras?.vozRenovacaoToken || order.vozRenovacaoToken;
    if (anterior) {
      const convite = await getVoiceInvite(anterior, env).catch(() => null);
      if (convite?.active && convite.status === 'pendente') return NextResponse.json({ ok: true, link: `/voz/gravar/${anterior}` });
    }
    const res = await createVoiceInvite({
      customerName: order.customerName,
      phone: order.customerPhone,
      notes: `Renovação pelo próprio cliente, pedido ${order.orderNumber || order.id}`,
      modo: 'renovar',
      voiceId: voz.voiceId,
      orderId: order.id,
    }, env);
    const token = res?.token || res?.invite?.token;
    if (!token) return NextResponse.json({ error: 'Não deu para criar o link de renovação.' }, { status: 500 });
    await updateOrder(order.id, { extras: { ...(order.extras || {}), vozRenovacaoToken: token } }, env).catch(() => {});
    return NextResponse.json({ ok: true, link: `/voz/gravar/${token}` });
  } catch (err) {
    console.error('[voice/renovar] Erro:', err?.message);
    return NextResponse.json({ error: 'Não deu para renovar a voz agora.' }, { status: 500 });
  }
}
