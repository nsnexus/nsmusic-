import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { readEnvValue } from '@/lib/envValue';
import { consultarCriacaoDeVoz } from '@/lib/kieVoiceApi';
import {
  listVoiceInvites,
  createVoiceInvite,
  toggleVoiceInvite,
  updateVoiceInvite,
  deleteVoiceInvite,
  recuperarConvitesPendentes
} from '@/lib/voiceInvites';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

export async function GET(req) {
  // Lista nomes e telefones de clientes: só admin (antes a rota respondia para qualquer um).
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;

  try {
    const invites = await listVoiceInvites(env);
    // Conclui sozinho os links que gravaram a voz mas não salvaram o final.
    const key = readEnvValue(env, 'KIE_API_KEY');
    let recuperados = [];
    if (key) {
      recuperados = await recuperarConvitesPendentes(invites, env, {
        consultar: (taskId) => consultarCriacaoDeVoz(taskId, key),
      });
    }
    return NextResponse.json({ ok: true, invites, recuperados: recuperados.length });
  } catch (err) {
    console.error('[admin/voice/invites] Erro ao listar convites:', err?.message);
    return NextResponse.json({ ok: false, error: 'Erro ao listar links de voz.' }, { status: 500 });
  }
}

export async function POST(req) {
  // Lista nomes e telefones de clientes: só admin (antes a rota respondia para qualquer um).
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;

  try {
    const body = await req.json();
    const { action } = body;

    if (action === 'create') {
      const { customerName, phone, notes } = body;
      const res = await createVoiceInvite({ customerName, phone, notes }, env);
      return NextResponse.json(res);
    }

    // Voz expirada na Kie: link para o cliente renovar lendo uma frase nova (mesmo Voice ID).
    if (action === 'renovar') {
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
      if (!orderId) return NextResponse.json({ error: 'Informe o pedido.' }, { status: 400 });
      const { getOrder } = await import('@/lib/supabaseDb');
      const order = await getOrder(orderId, env);
      const voiceId = order?.customVoiceId || order?.extras?.customVoiceId;
      if (!order || !voiceId) return NextResponse.json({ error: 'Este pedido não tem voz clonada vinculada.' }, { status: 404 });
      const res = await createVoiceInvite({
        customerName: order.customerName, phone: order.customerPhone,
        notes: `Renovação da voz do pedido ${order.orderNumber || order.id}`,
        modo: 'renovar', voiceId, orderId: order.id,
      }, env);
      return NextResponse.json(res);
    }

    if (action === 'toggle') {
      const { token, active } = body;
      if (!token) return NextResponse.json({ error: 'Token é obrigatório.' }, { status: 400 });
      const res = await toggleVoiceInvite(token, active, env);
      return NextResponse.json(res);
    }

    if (action === 'link_contact') {
      const { token, phone, customerName } = body;
      if (!token) return NextResponse.json({ error: 'Token é obrigatório.' }, { status: 400 });
      const res = await updateVoiceInvite(token, { phone, customerName }, env);
      return NextResponse.json(res);
    }

    if (action === 'delete') {
      const { token } = body;
      if (!token) return NextResponse.json({ error: 'Token é obrigatório.' }, { status: 400 });
      const res = await deleteVoiceInvite(token, env);
      return NextResponse.json(res, { status: res.ok ? 200 : 500 });
    }

    return NextResponse.json({ error: 'Ação não reconhecida.' }, { status: 400 });
  } catch (err) {
    console.error('[admin/voice/invites] Erro ao processar:', err?.message);
    return NextResponse.json({ ok: false, error: 'Não foi possível concluir agora. Tente de novo.' }, { status: 500 });
  }
}
