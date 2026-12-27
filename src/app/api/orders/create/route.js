import { NextResponse } from 'next/server';
import { calcularCota } from '@/lib/cotaGeracoes';
import { buscarPedidosDaPessoa } from '@/lib/cotaConsulta';
import { lerResetDeCota } from '@/lib/cotaReset';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { createOrder } from '@/lib/supabaseDb';
import { isContactBlocked } from '@/lib/blocklist';
import { obterIpDoCliente, isBlockedByIpLimit } from '@/lib/cotaPorIp';
import { generateUniqueOrderNumber } from '@/lib/orderNumber';
import { generatePhoneVariants } from '@/lib/orderLookup';
import { getCustomer } from '@/lib/auth';
import { claimCookieName, hashOrderClaim } from '@/lib/orderClaim';

export const runtime = 'edge';
export { generateUniqueOrderNumber };

// Cota de gerações por telefone/e-mail: 5 músicas grátis. A cada compra paga, acrescenta mais 5 à cota
// (ver src/lib/cotaGeracoes.js). Se o cliente gerou 5 músicas e não pagou nenhuma, o bloqueio automático
// é acionado para impedir abuso e custos desnecessários com a API Suno/Kie.ai.
// `opcoes.ignorarPedido` (número do pedido): usado na geração da música, quando o pedido já existe
// e não pode contar contra ele mesmo (ver suno/generate).
export async function isBlockedByFreeLimit(phone, email, env = {}, opcoes = {}) {
  const digits = phone ? phone.replace(/\D/g, '') : '';
  const hasEmail = Boolean(email && email.includes('@'));

  if (digits.length < 10 && !hasEmail) {
    return false;
  }

  const supabase = getSupabaseEdge(env);
  if (!supabase) return false;

  try {
    const { pedidos, erro } = await buscarPedidosDaPessoa(supabase, { phone: digits.length >= 10 ? phone : '', email: hasEmail ? email : '' });
    if (erro) {
      // Falha aberta de propósito (não derruba venda por falha técnica), mas registrada.
      console.warn('[isBlockedByFreeLimit] Erro ao consultar cota no Supabase:', erro);
      if (pedidos.length === 0) return false;
    }
    const resetAt = phone ? await lerResetDeCota(phone, env) : '';
    const contados = opcoes.ignorarPedido ? pedidos.filter((p) => p.orderNumber !== opcoes.ignorarPedido) : pedidos;
    return Boolean(calcularCota(contados, { resetAt }).bloqueado);
  } catch (e) {
    console.warn('[isBlockedByFreeLimit] Exceção ao verificar cota:', e.message);
  }

  return false;
}

export async function POST(req) {
  try {
    let env = {};
    try {
      const ctx = getRequestContext();
      if (ctx?.env) env = ctx.env;
    } catch (e) {}

    const formData = await req.json();
    const authenticatedCustomer = await getCustomer(req, env);
    const familiaRef = typeof formData.familiaRef === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(formData.familiaRef)
      ? formData.familiaRef
      : null;

    // O aceite dos termos é implícito ao avançar na criação
    const isWizardStep = typeof formData.productionStatus === 'string' && formData.productionStatus.startsWith('ETAPA_');

    // A história só é estritamente obrigatória quando avançando para a geração de letra (Etapa 5)
    const hasStory = Boolean(formData.story && formData.story.trim().length >= 10);
    const hasCustomLyrics = Boolean(formData.lyrics && formData.lyrics.trim().length >= 20);
    if (!isWizardStep && !hasStory && !hasCustomLyrics) {
      return NextResponse.json({ error: 'A história da homenagem é obrigatória para a criação do pedido.' }, { status: 400 });
    }

    // Trava de bloqueio manual (Blacklist do administrador)
    const ipDoCliente = obterIpDoCliente(req);
    const manualBlock = await isContactBlocked(formData.customerPhone, formData.customerEmail, env, ipDoCliente);
    if (manualBlock.blocked) {
      return NextResponse.json(
        {
          error: 'Este contato foi bloqueado para novas gerações na plataforma. Entre em contato com o suporte para mais informações.',
          blocked: true,
          reason: manualBlock.reason || 'manual_block'
        },
        { status: 403 }
      );
    }

    // Trava de cota automática (5 músicas sem pagamento -> bloqueio automático)
    const isSecondGenRequested = Boolean(
      formData.origem === 'segunda_geracao' ||
      formData.origem === 'segunda_musica' ||
      formData.isSecondGeneration
    );
    if (!isSecondGenRequested) {
      let isFreeLimitBlocked = (await isBlockedByFreeLimit(formData.customerPhone, formData.customerEmail, env))
        || (await isBlockedByIpLimit(ipDoCliente, env));
      // Quem tem Pacote Família com geração extra sobrando não cai na cota: o pedido novo vai sair
      // pago na hora de gerar (src/lib/geracoesExtras.js).
      if (isFreeLimitBlocked && formData.customerPhone) {
        try {
          const { encontrarPacoteComSaldo } = await import('@/lib/geracoesExtras');
          if (await encontrarPacoteComSaldo(formData.customerPhone, env)) isFreeLimitBlocked = false;
        } catch (e) {
          console.warn('[orders/create] Falha ao conferir Pacote Família:', e?.message);
        }
      }
      if (isFreeLimitBlocked) {
        return NextResponse.json(
          {
            error: 'Você atingiu o limite de músicas geradas sem pagamento. Para liberar novas músicas, finalize o pagamento de uma das suas criações.',
            blocked: true,
            reason: 'cota_excedida'
          },
          { status: 403 }
        );
      }
    }

    const orderNumber = await generateUniqueOrderNumber(env);
    const createdAtIso = new Date().toISOString();
    const claimToken = `${crypto.randomUUID()}${crypto.randomUUID()}`;
    const referralCode = typeof formData.referralCode === 'string' && /^[a-z0-9]{6,32}$/.test(formData.referralCode.trim().toLowerCase())
      ? formData.referralCode.trim().toLowerCase() : null;

    // Suporte a voz personalizada do cliente (timbre clonado)
    let customVoiceId = formData.customVoiceId || formData.custom_voice_id || null;
    let isCustomVoice = Boolean(formData.isCustomVoice || formData.is_custom_voice || formData.voiceType === 'minha_voz');
    if ((isCustomVoice || formData.voiceType === 'minha_voz') && !customVoiceId && formData.customerPhone) {
      try {
        const { findCustomerVoice } = await import('@/lib/customerVoices');
        const v = await findCustomerVoice(formData.customerPhone, env);
        if (v && v.status === 'ativo' && v.voiceId) {
          customVoiceId = v.voiceId;
          isCustomVoice = true;
        }
      } catch (e) {}
    }

    // Suporte ao bônus da 2ª geração de músicas (4 músicas = 2 gerações pagas)
    let isSecondGenApproved = false;
    let resolvedParentOrderId = formData.orderRef || formData.parentOrderId || null;
    let inheritedAddons = {};
    let vaga = null;
    const wantsSecondGen = Boolean(
      formData.origem === 'segunda_geracao' ||
      formData.origem === 'segunda_musica' ||
      formData.isSecondGeneration
    );

    if (resolvedParentOrderId && wantsSecondGen) {
      try {
        const { getOrder, updateOrder } = await import('@/lib/supabaseDb');
        const parentOrder = await getOrder(resolvedParentOrderId, env);
        const { vagaParaBonus } = await import('@/lib/bonusAutomatico');
        vaga = parentOrder ? await vagaParaBonus(parentOrder, null, env) : null;
        if (vaga?.ok) {
          resolvedParentOrderId = parentOrder.id || resolvedParentOrderId;
          isSecondGenApproved = true;
          inheritedAddons = {
            hasVideoAccess: Boolean(parentOrder.hasVideoAccess || parentOrder.videoAddonPaid),
            hasCartaAccess: Boolean(parentOrder.hasCartaAccess || parentOrder.cartaAddonPaid),
            hasRetrospectivaAccess: Boolean(parentOrder.hasRetrospectivaAccess || parentOrder.retrospectivaAddonPaid),
          };
          // O consumo da 2ª geração (segundaGeracaoUsada: true) NÃO é marcado aqui na criação.
          // Só é concluído quando a música for de fato gerada na IA (updateTaskResult).
        }
      } catch (err) {
        console.warn('[orders/create] Falha ao verificar bônus de 2ª geração:', err?.message);
      }
    }

    // Bônus automático por telefone: se este cliente já pagou uma música e a 2ª geração dele ainda
    // está sobrando, o pedido novo vira esse bônus — mesmo que ele não tenha vindo pelo link do
    // bônus (muitos clientes criam pedido novo e o bônus ficava perdido no pedido pago).
    // Ver src/lib/bonusAutomatico.js. O consumo só é marcado quando a música é gerada.
    let bonusAutomatico = false;
    let parentOrderNumber = null;
    if (!isSecondGenApproved && formData.customerPhone && !familiaRef) {
      try {
        const { encontrarBonusDisponivel, camposDoBonus } = await import('@/lib/bonusAutomatico');
        // Sem pedido explícito de 2ª geração, o vínculo automático só vale se o pedido pago for de hoje.
        const eligibleParent = await encontrarBonusDisponivel(formData.customerPhone, env, { somenteMesmoDia: !wantsSecondGen });
        if (eligibleParent) {
          const campos = camposDoBonus(eligibleParent, { automatico: !wantsSecondGen });
          resolvedParentOrderId = eligibleParent.id;
          parentOrderNumber = eligibleParent.orderNumber || null;
          isSecondGenApproved = true;
          bonusAutomatico = !wantsSecondGen;
          inheritedAddons = {
            hasVideoAccess: campos.hasVideoAccess,
            hasCartaAccess: campos.hasCartaAccess,
            hasRetrospectivaAccess: campos.hasRetrospectivaAccess,
            ...(bonusAutomatico ? { bonusVinculadoPorTelefone: true, bonusVinculadoEm: campos.bonusVinculadoEm } : {}),
          };
        }
      } catch (phoneErr) {
        console.warn('[orders/create] Falha ao auto-vincular 2ª geração por telefone:', phoneErr?.message);
      }
    }

    // Pediu a bônus por um pedido PAGO que já usou a dele, e não há outra sobrando. Quem tem extra do
    // Pacote Família segue como música extra (sai paga ao gerar); os outros recebem a explicação.
    if (wantsSecondGen && !isSecondGenApproved && vaga && !vaga.ok) {
      const { encontrarPacoteComSaldo } = await import('@/lib/geracoesExtras');
      const pacote = formData.customerPhone ? await encontrarPacoteComSaldo(formData.customerPhone, env).catch(() => null) : null;
      const { getOrder } = await import('@/lib/supabaseDb');
      const { pedidoEhPago, ERRO_BONUS_USADA } = await import('@/lib/bonusAutomatico');
      const pai = await getOrder(resolvedParentOrderId, env).catch(() => null);
      if (!pacote && pedidoEhPago(pai)) {
        return NextResponse.json({ error: ERRO_BONUS_USADA, reason: 'bonus_usada' }, { status: 403 });
      }
      if (pacote) resolvedParentOrderId = null;
    }

    // -------------------------------------------------------------------------
    // Atribuição de Tráfego e Plataforma (TikTok, Meta, Google, etc.)
    // Se o pedido não veio com tracking de anúncio pago inequívoco no request,
    // herda a atribuição de campanha do pedido pai ou do histórico recente do cliente (30 dias).
    // Evita que recriações de versão (versão 2) sejam marcadas como "Direto / Outros".
    // -------------------------------------------------------------------------
    let finalTrafficSource = formData.trafficSource || formData.platform || null;
    let finalUtmSource = formData.utmSource || null;
    let finalUtmMedium = formData.utmMedium || null;
    let finalUtmCampaign = formData.utmCampaign || null;
    let finalUtmContent = formData.utmContent || null;
    let finalUtmTerm = formData.utmTerm || null;
    let finalFbclid = formData.fbclid || null;
    let finalTtclid = formData.ttclid || null;
    let finalGclid = formData.gclid || null;
    let finalReferrer = formData.referrer || null;
    let attributionInheritedFrom = null;
    let inheritedOrderId = null;

    const hasExplicitPaidTracking = Boolean(
      finalTtclid ||
      finalFbclid ||
      finalGclid ||
      finalTrafficSource === 'tiktok_ads' ||
      finalTrafficSource === 'facebook_ads' ||
      finalTrafficSource === 'google_ads' ||
      /tiktok|bytedance|\btt\b|tt_/i.test(finalUtmSource || '') ||
      /tiktok|bytedance/i.test(finalUtmCampaign || '') ||
      /facebook|meta|\bfb\b|instagram|\big\b|ig_/i.test(finalUtmSource || '') ||
      /facebook|instagram/i.test(finalUtmCampaign || '') ||
      /google|adwords|\bgads\b/i.test(finalUtmSource || '') ||
      /google_ads|gads/i.test(finalUtmCampaign || '')
    );

    if (!hasExplicitPaidTracking) {
      // 1. Tenta herdar do pedido pai (se fornecido orderRef / parentOrderId)
      const parentIdToInspect = resolvedParentOrderId || formData.orderRef || formData.parentOrderId;
      let inheritedPaidOrder = null;

      if (parentIdToInspect) {
        try {
          const { getOrder } = await import('@/lib/supabaseDb');
          const pOrder = await getOrder(parentIdToInspect, env);
          if (pOrder) {
            const pSource = pOrder.trafficSource || pOrder.extras?.trafficSource || pOrder.extras?.platform;
            const pTtclid = pOrder.ttclid || pOrder.extras?.ttclid;
            const pFbclid = pOrder.fbclid || pOrder.extras?.fbclid;
            const pGclid = pOrder.gclid || pOrder.extras?.gclid;
            const pUtmSource = pOrder.utmSource || pOrder.extras?.utmSource || pOrder.extras?.utm_source;
            const pUtmCampaign = pOrder.utmCampaign || pOrder.extras?.utmCampaign || pOrder.extras?.utm_campaign;

            const isParentPaid = Boolean(
              pTtclid || pFbclid || pGclid ||
              pSource === 'tiktok_ads' || pSource === 'facebook_ads' || pSource === 'google_ads' ||
              /tiktok|bytedance|\btt\b|tt_/i.test(pUtmSource || '') ||
              /tiktok|bytedance/i.test(pUtmCampaign || '') ||
              /facebook|meta|\bfb\b|instagram|\big\b|ig_/i.test(pUtmSource || '') ||
              /google|adwords|\bgads\b/i.test(pUtmSource || '')
            );

            if (isParentPaid) {
              inheritedPaidOrder = pOrder;
              attributionInheritedFrom = 'parent_order';
              inheritedOrderId = pOrder.id;
            }
          }
        } catch (pErr) {
          console.warn('[orders/create] Falha ao inspecionar atribuição do pedido pai:', pErr?.message);
        }
      }

      // 2. Se não encontrou no pedido pai, busca pedidos recentes do mesmo telefone nos últimos 30 dias
      if (!inheritedPaidOrder && formData.customerPhone) {
        try {
          const { findOrdersByPhone } = await import('@/lib/orderLookup');
          const recentOrders = await findOrdersByPhone(formData.customerPhone, env, 10);
          const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);

          for (const cand of recentOrders) {
            const candTime = cand.createdAt ? new Date(cand.createdAt).getTime() : 0;
            if (candTime > 0 && candTime < thirtyDaysAgo) continue;

            const cSource = cand.trafficSource || cand.extras?.trafficSource || cand.extras?.platform;
            const cTtclid = cand.ttclid || cand.extras?.ttclid;
            const cFbclid = cand.fbclid || cand.extras?.fbclid;
            const cGclid = cand.gclid || cand.extras?.gclid;
            const cUtmSource = cand.utmSource || cand.extras?.utmSource || cand.extras?.utm_source;
            const cUtmCampaign = cand.utmCampaign || cand.extras?.utmCampaign || cand.extras?.utm_campaign;

            const isCandPaid = Boolean(
              cTtclid || cFbclid || cGclid ||
              cSource === 'tiktok_ads' || cSource === 'facebook_ads' || cSource === 'google_ads' ||
              /tiktok|bytedance|\btt\b|tt_/i.test(cUtmSource || '') ||
              /tiktok|bytedance/i.test(cUtmCampaign || '') ||
              /facebook|meta|\bfb\b|instagram|\big\b|ig_/i.test(cUtmSource || '') ||
              /google|adwords|\bgads\b/i.test(cUtmSource || '')
            );

            if (isCandPaid) {
              inheritedPaidOrder = cand;
              attributionInheritedFrom = 'customer_history';
              inheritedOrderId = cand.id;
              break;
            }
          }
        } catch (phoneErr) {
          console.warn('[orders/create] Falha ao inspecionar atribuição por telefone do cliente:', phoneErr?.message);
        }
      }

      // 3. Aplica os dados herdados se localizados
      if (inheritedPaidOrder) {
        const iExtras = (inheritedPaidOrder.extras && typeof inheritedPaidOrder.extras === 'object') ? inheritedPaidOrder.extras : {};
        if (
          inheritedPaidOrder.ttclid ||
          iExtras.ttclid ||
          /tiktok|bytedance|\btt\b|tt_/i.test(inheritedPaidOrder.utmSource || iExtras.utmSource || iExtras.utm_source || '') ||
          /tiktok|bytedance/i.test(inheritedPaidOrder.utmCampaign || iExtras.utmCampaign || iExtras.utm_campaign || '')
        ) {
          finalTrafficSource = 'tiktok_ads';
        } else if (
          inheritedPaidOrder.fbclid ||
          iExtras.fbclid ||
          /facebook|meta|\bfb\b|instagram|\big\b|ig_/i.test(inheritedPaidOrder.utmSource || iExtras.utmSource || iExtras.utm_source || '')
        ) {
          finalTrafficSource = 'facebook_ads';
        } else if (
          inheritedPaidOrder.gclid ||
          iExtras.gclid ||
          /google|adwords|\bgads\b/i.test(inheritedPaidOrder.utmSource || iExtras.utmSource || iExtras.utm_source || '')
        ) {
          finalTrafficSource = 'google_ads';
        } else {
          finalTrafficSource = inheritedPaidOrder.trafficSource || iExtras.trafficSource || iExtras.platform || 'facebook_ads';
        }

        finalUtmSource = inheritedPaidOrder.utmSource || iExtras.utmSource || iExtras.utm_source || finalUtmSource;
        finalUtmMedium = inheritedPaidOrder.utmMedium || iExtras.utmMedium || iExtras.utm_medium || finalUtmMedium;
        finalUtmCampaign = inheritedPaidOrder.utmCampaign || iExtras.utmCampaign || iExtras.utm_campaign || finalUtmCampaign;
        finalUtmContent = inheritedPaidOrder.utmContent || iExtras.utmContent || iExtras.utm_content || finalUtmContent;
        finalUtmTerm = inheritedPaidOrder.utmTerm || iExtras.utmTerm || iExtras.utm_term || finalUtmTerm;
        finalFbclid = inheritedPaidOrder.fbclid || iExtras.fbclid || finalFbclid;
        finalTtclid = inheritedPaidOrder.ttclid || iExtras.ttclid || finalTtclid;
        finalGclid = inheritedPaidOrder.gclid || iExtras.gclid || finalGclid;
        finalReferrer = inheritedPaidOrder.referrer || iExtras.referrer || finalReferrer;
      }
    }

    // Metadados técnicos do cliente para Conversions API (Meta CAPI e TikTok Events API)
    // Permite correspondência avançada precisa enviando o IP real (via Cloudflare Edge) e o User-Agent
    const clientIp = req.headers?.get?.('cf-connecting-ip') ||
      req.headers?.get?.('x-real-ip') ||
      req.headers?.get?.('x-forwarded-for')?.split(',')[0]?.trim() ||
      null;
    const clientUserAgent = req.headers?.get?.('user-agent') || formData.userAgent || null;

    const cookieHeader = req.headers?.get?.('cookie') || '';
    const fbpCookieMatch = cookieHeader.match(/(?:^|;\s*)_fbp=([^;]+)/);
    const fbcCookieMatch = cookieHeader.match(/(?:^|;\s*)_fbc=([^;]+)/);
    const fbpFromCookie = fbpCookieMatch ? decodeURIComponent(fbpCookieMatch[1]) : null;
    const fbcFromCookie = fbcCookieMatch ? decodeURIComponent(fbcCookieMatch[1]) : null;

    const finalFbp = formData.fbp || fbpFromCookie || null;
    const finalFbc = formData.fbc || fbcFromCookie || (finalFbclid ? `fb.1.${Math.floor(Date.now() / 1000)}.${finalFbclid}` : null);

    const orderPayload = {
      orderNumber,
      // Nunca vincule o pedido a um userId fornecido pelo navegador. Se houver
      // sessão válida, a conta vem do token confirmado pelo Supabase.
      userId: authenticatedCustomer?.uid || null,
      ownerClaimHash: await hashOrderClaim(claimToken),
      referralCode,
      customerName: formData.customerName || 'Cliente',
      customerPhone: formData.customerPhone || '',
      customerEmail: formData.customerEmail || '',
      clientIp,
      clientUserAgent,
      fbc: finalFbc,
      fbp: finalFbp,
      honoreeName: formData.honoreeName || '',
      recipientType: formData.recipientType || '',
      relationship: formData.relationship || '',
      occasion: formData.occasion || '',
      story: formData.story || '',
      importantMoments: formData.importantMoments || '',
      musicStyle: formData.musicStyle || '',
      musicMood: formData.musicMood || '',
      voiceType: formData.voiceType || '',
      customVoiceId: customVoiceId || null,
      isCustomVoice: Boolean(isCustomVoice && customVoiceId),
      coverUrl: formData.coverUrl || '',
      lyrics: formData.lyrics || '',
      termsAccepted: true,
      termsAcceptedAt: createdAtIso,
      whatsappRequested: Boolean(formData.customerPhone),
      paymentStatus: isSecondGenApproved ? 'PAGAMENTO_APROVADO' : 'AGUARDANDO_PAGAMENTO',
      paidAmount: isSecondGenApproved ? 0 : 0,
      paidSku: isSecondGenApproved ? 'segunda_geracao_bonus' : null,
      ...(familiaRef ? { familiaRef } : {}),
      parentOrderId: resolvedParentOrderId || null,
      isSecondGeneration: isSecondGenApproved,
      ...inheritedAddons,
      productionStatus: formData.productionStatus || (formData.lyrics ? 'LETRA_CRIADA' : 'EM_PRODUCAO'),
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      // Atribuição de plataforma de aquisição e tráfego
      trafficSource: finalTrafficSource || 'direto',
      utmSource: finalUtmSource,
      utmMedium: finalUtmMedium,
      utmCampaign: finalUtmCampaign,
      utmContent: finalUtmContent,
      utmTerm: finalUtmTerm,
      fbclid: finalFbclid,
      ttclid: finalTtclid,
      gclid: finalGclid,
      referrer: finalReferrer,
      attributionInheritedFrom: attributionInheritedFrom || null,
      inheritedOrderId: inheritedOrderId || null,
    };

    const created = await createOrder(orderPayload, env);

    if (resolvedParentOrderId && isSecondGenApproved) {
      try {
        const { updateOrder } = await import('@/lib/supabaseDb');
        const { camposDaVaga } = await import('@/lib/bonusAutomatico');
        await updateOrder(resolvedParentOrderId, camposDaVaga(created.id, { comprada: Boolean(vaga?.ok && vaga.comprada) }), env);
      } catch (linkErr) {
        console.warn('[orders/create] Falha ao vincular secondGenerationOrderId no pedido pai:', linkErr?.message);
      }
    }

    // A indicação é opcional, mas só pode ser registrada para uma conta autenticada.
    // O crédito em si continua bloqueado até o pagamento confirmado no servidor.
    if (authenticatedCustomer?.uid && typeof formData.referralCode === 'string') {
      const code = formData.referralCode.trim().toLowerCase();
      if (code) {
        const { getSupabaseEdge } = await import('@/lib/supabase-edge');
        const supabase = getSupabaseEdge(env);
        const { data: referrer } = await supabase.from('credit_accounts').select('user_id').eq('referral_code', code).maybeSingle();
        if (referrer?.user_id && referrer.user_id !== authenticatedCustomer.uid) {
          const { error } = await supabase.rpc('attach_referral_to_customer', { p_user_id: authenticatedCustomer.uid, p_code: code });
          if (error) console.warn('[orders/create] Indicação aguardando conciliação.');
        }
      }
    }

    console.log(`[API /orders/create] Pedido criado com sucesso! ID: ${created.id}, Número: ${created.orderNumber}`);

    const response = NextResponse.json({
      success: true,
      orderId: created.id,
      orderNumber: created.orderNumber,
      isSecondGeneration: isSecondGenApproved,
      paymentStatus: isSecondGenApproved ? 'PAGAMENTO_APROVADO' : 'AGUARDANDO_PAGAMENTO',
      parentOrderId: resolvedParentOrderId || null,
      bonusAutomatico,
      parentOrderNumber,
    }, { status: 200 });
    response.cookies.set(claimCookieName(created.id), claimToken, { httpOnly: true, secure: new URL(req.url).protocol === 'https:', sameSite: 'lax', path: '/', maxAge: 30 * 24 * 60 * 60 });
    return response;

  } catch (error) {
    console.error("Erro na API /api/orders/create:", error);
    return NextResponse.json({ error: error.message || 'Erro ao criar pedido no banco de dados' }, { status: 500 });
  }
}
