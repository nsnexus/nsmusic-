import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { getVoiceInvite, updateVoiceInvite } from '@/lib/voiceInvites';
import { readEnvValue } from '@/lib/envValue';
import { generoValido } from '@/lib/kieVoice';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

export async function GET(req, { params }) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const token = params?.token;
  if (!token) {
    return NextResponse.json({ ok: false, error: 'Token não fornecido.' }, { status: 400 });
  }

  try {
    const invite = await getVoiceInvite(token, env);
    if (!invite) {
      return NextResponse.json({ ok: false, error: 'Link de gravação não encontrado ou inválido.' }, { status: 404 });
    }

    if (invite.active === false) {
      return NextResponse.json({
        ok: false,
        deactivated: true,
        customerName: invite.customerName,
        error: 'Este link de gravação foi desativado pelo administrador.'
      }, { status: 403 });
    }

    return NextResponse.json({
      ok: true,
      invite: {
        token: invite.token,
        customerName: invite.customerName,
        phone: invite.phone,
        status: invite.status,
        active: invite.active,
        voiceId: invite.voiceId,
        sampleAudioUrl: invite.sampleAudioUrl,
        modo: invite.modo || null
      }
    });
  } catch (err) {
    console.error('[voice/invite/token] Erro ao buscar convite:', err?.message);
    return NextResponse.json({ ok: false, error: 'Erro ao validar link de gravação.' }, { status: 500 });
  }
}

export async function POST(req, { params }) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const token = params?.token;
  if (!token) {
    return NextResponse.json({ ok: false, error: 'Token não fornecido.' }, { status: 400 });
  }

  try {
    const invite = await getVoiceInvite(token, env);
    if (!invite) {
      return NextResponse.json({ ok: false, error: 'Link de gravação não encontrado.' }, { status: 404 });
    }

    if (invite.active === false) {
      return NextResponse.json({ ok: false, error: 'Este link foi desativado e não aceita mais gravações.' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const { voiceId, voiceRecordingId, sampleAudioUrl, verifyAudioUrl, phone, customerName, voiceTaskId } = body;
    const generoVoz = generoValido(body.generoVoz) || generoValido(invite.generoVoz);

    // Passo intermediário: a voz foi enviada à IA. Guarda a tarefa para o painel conseguir concluir
    // o link sozinho se o salvamento final não chegar (cliente fechou a tela, rede caiu, banco lento).
    if (!voiceId && voiceTaskId) {
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(String(voiceTaskId))) {
        return NextResponse.json({ ok: false, error: 'Tarefa inválida.' }, { status: 400 });
      }
      await updateVoiceInvite(token, {
        voiceTaskId: String(voiceTaskId),
        generoVoz,
        sampleAudioUrl: sampleAudioUrl || invite.sampleAudioUrl || null,
        verifyAudioUrl: verifyAudioUrl || invite.verifyAudioUrl || null,
        gravadoEm: new Date().toISOString(),
      }, env);
      return NextResponse.json({ ok: true, registrado: true });
    }

    if (!voiceId) {
      return NextResponse.json({ ok: false, error: 'voiceId é obrigatório para concluir o cadastro.' }, { status: 400 });
    }
    const renovacao = invite.modo === 'renovar';
    if (renovacao && voiceId !== invite.voiceId) {
      return NextResponse.json({ ok: false, error: 'Este link renova outra voz.' }, { status: 400 });
    }

    // Só marca "concluído" se a Kie disser que a voz pode ser usada: a tarefa de validação fica
    // "success" antes disso, e vozes vencidas também aparecem como "success" (10/12/2026).
    // Sem resposta conclusiva (ex.: 422 logo após criar), salva, mas não gera sozinho.
    let vozPronta = null;
    const kieKey = readEnvValue(env, 'KIE_API_KEY');
    if (kieKey && /^[A-Za-z0-9_-]{8,80}$/.test(String(voiceId))) {
      const { checarVozDisponivel } = await import('@/lib/kieVoiceApi');
      const r = await checarVozDisponivel(String(voiceId), kieKey);
      vozPronta = r.disponivel;
      if (r.disponivel === false) {
        return NextResponse.json({
          ok: false,
          error: r.expirada
            ? 'A IA não aceitou a renovação da voz. Leia a frase de novo, com calma e em voz clara.'
            : 'A IA ainda não liberou sua voz. Espere alguns segundos e toque de novo.',
        }, { status: 409 });
      }
    }

    const res = await updateVoiceInvite(token, {
      voiceId,
      generoVoz,
      voiceRecordingId: voiceRecordingId || null,
      sampleAudioUrl: sampleAudioUrl || null,
      verifyAudioUrl: verifyAudioUrl || null,
      phone: phone || invite.phone,
      customerName: customerName || invite.customerName,
      status: 'concluido',
      voiceTaskId: null,
      ...(renovacao ? { renovadaEm: new Date().toISOString() } : {})
    }, env);
    if (!res?.ok) {
      return NextResponse.json({ ok: false, error: res?.error || 'Não foi possível registrar a voz.' }, { status: 500 });
    }

    // Vincula a voz clonada a qualquer pedido pendente associado ao telefone
    const effectivePhone = phone || invite.phone;
    const pedidosDaVoz = renovacao && invite.orderId ? [invite.orderId] : [];
    if (effectivePhone && !renovacao) {
      try {
        const { getSupabaseEdge } = await import('@/lib/supabase-edge');
        const { updateOrder } = await import('@/lib/supabaseDb');
        const { sanitizePhone } = await import('@/lib/customerVoices');
        const supabase = getSupabaseEdge(env);
        const cleanPhone = sanitizePhone(effectivePhone);
        if (supabase && cleanPhone) {
          const localDigits = cleanPhone.startsWith('55') ? cleanPhone.slice(2) : cleanPhone;
          const { data: matchedOrders } = await supabase
            .from('orders')
            .select('id, payment_intent_sku, extras, lyrics, custom_voice_id, is_custom_voice')
            .or(`customer_phone.ilike.%${localDigits}%,customer_phone.ilike.%${cleanPhone}%`)
            .order('created_at', { ascending: false })
            .limit(3);

          for (const ord of matchedOrders || []) {
            const hasComboOrVoice = ord.payment_intent_sku === 'combo_voz' || ord.extras?.hasCustomVoiceAccess || ord.extras?.customVoiceAddonPaid;
            if (hasComboOrVoice && !ord.custom_voice_id) {
              await updateOrder(ord.id, {
                customVoiceId: voiceId,
                generoVoz,
                voiceRecordingId: voiceRecordingId || null,
                isCustomVoice: true,
                voiceType: 'minha_voz',
                hasCustomVoiceAccess: true
              }, env);
              pedidosDaVoz.push(ord.id);
            }
          }
        }
      } catch (linkErr) {
        console.warn('[voice/invite/token] Não foi possível vincular a pedidos existentes:', linkErr.message);
      }
    }

    // Música nova feita com voz comum enquanto a do cliente estava vencida: sem ligar a voz ao pedido
    // aqui, a geração logo abaixo era pulada e nada acontecia depois da renovação (28/12/2026).
    const ligarVoz = vozPronta === true ? { customVoiceId: voiceId, isCustomVoice: true, voiceType: 'minha_voz' } : {};
    if (renovacao && invite.orderId && (generoVoz || vozPronta === true)) {
      const { updateOrder } = await import('@/lib/supabaseDb');
      await updateOrder(invite.orderId, { ...ligarVoz, ...(generoVoz ? { generoVoz } : {}) }, env).catch((e) => console.warn('[voice/invite/token] Não salvou o gênero da voz:', e?.message));
    }

    // Voz confirmada pela Kie: gera a música com ela agora, antes que expire.
    let geracoesIniciadas = 0;
    if (vozPronta === true && pedidosDaVoz.length) {
      const { gerarComVozPronta } = await import('@/lib/vozProntaGerar');
      geracoesIniciadas = (await gerarComVozPronta(pedidosDaVoz, String(voiceId), env)).length;
    }

    return NextResponse.json({
      ok: true,
      geracoesIniciadas,
      message: 'Voz clonada e vinculada ao contato com sucesso!',
      voiceId,
      customerName: res.invite?.customerName,
      phone: res.invite?.phone
    });
  } catch (err) {
    console.error('[voice/invite/token] Erro ao registrar conclusão:', err?.message);
    return NextResponse.json({ ok: false, error: 'Não foi possível registrar a voz agora. Tente de novo.' }, { status: 500 });
  }
}
