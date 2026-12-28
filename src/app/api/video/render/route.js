import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { getOrder, updateOrder } from '@/lib/supabaseDb';

export const runtime = 'edge';

/**
 * Rota para acionamento da renderização de vídeo na VPS.
 * Se VPS_VIDEO_URL não estiver configurada, responde com vpsEnabled = false
 * sem gerar erros, preservando a retrocompatibilidade com a produção atual.
 */
export async function POST(req) {
  try {
    let env = {};
    try {
      const ctx = getRequestContext();
      if (ctx?.env) env = ctx.env;
    } catch (e) {}

    const vpsVideoUrl = String(env?.VPS_VIDEO_URL || process.env.VPS_VIDEO_URL || '').trim();
    const vpsSecret = String(env?.VPS_VIDEO_SECRET || process.env.VPS_VIDEO_SECRET || '').trim();

    // Vídeo de fotos só vai para a VPS com VIDEO_RENDER_ON_VPS=true (liga depois que a VPS de
    // vídeo estiver no ar). Desligado, o cliente gera no próprio aparelho, como hoje.
    const renderNaVps = String(env?.VIDEO_RENDER_ON_VPS || process.env.VIDEO_RENDER_ON_VPS || '').trim().toLowerCase() === 'true';

    // Se a VPS ainda não estiver configurada no ambiente, retorna gracefully
    if (!vpsVideoUrl || !renderNaVps) {
      return NextResponse.json({
        success: false,
        vpsEnabled: false,
        message: 'VPS de vídeo não configurada neste ambiente.',
      }, { status: 200 });
    }

    const body = await req.json().catch(() => ({}));
    const { orderId, imageUrls, selectedVideoTrack } = body || {};

    if (!orderId || typeof orderId !== 'string') {
      return NextResponse.json({ error: 'orderId obrigatório' }, { status: 400 });
    }

    const order = await getOrder(orderId, env);
    if (!order) {
      return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 });
    }

    // Valida se o pedido tem acesso ao recurso de vídeo
    const hasAccess = Boolean(order.hasVideoAccess || order.videoAddonPaid || order.has_video_access);
    if (!hasAccess) {
      return NextResponse.json({ error: 'Este pedido não possui acesso liberado para o vídeo.' }, { status: 403 });
    }

    const cleanUrls = Array.isArray(imageUrls)
      ? imageUrls.filter(u => typeof u === 'string' && u.startsWith('http'))
      : (Array.isArray(order.slideshowImages) ? order.slideshowImages : []);

    if (cleanUrls.length < 1) {
      return NextResponse.json({ error: 'Pelo menos uma foto é necessária para gerar o vídeo.' }, { status: 400 });
    }

    // Faixa escolhida pelo cliente, na mesma ordem da tela (EntregaView): a segunda versão é
    // audioFiles[1]. Antes procurava em `secondAudioUrl`, que nenhum pedido tem, e todo vídeo saía
    // com a primeira versão (caso de 28/12/2026).
    const faixas = (Array.isArray(order.audioFiles) ? order.audioFiles : []).map((f) => (typeof f === 'string' ? f : f?.url) || '');
    const primeira = order.audioUrl || order.audio_url || faixas[0] || '';
    const audioUrl = selectedVideoTrack === 'v2' && faixas[1] ? faixas[1] : primeira;

    if (!audioUrl) {
      return NextResponse.json({ error: 'Nenhuma música encontrada para este pedido.' }, { status: 400 });
    }

    // Atualiza status do pedido para GERANDO no Supabase
    await updateOrder(orderId, {
      videoStatus: 'GERANDO',
      videoProgress: 10,
      slideshowImages: cleanUrls,
    }, env).catch(e => console.warn('[VideoRender] Falha ao marcar GERANDO:', e?.message));

    // Dispara chamada HTTP para a VPS (normaliza porta :3100 e substitui IP direto pelo domínio com HTTPS para evitar Cloudflare Error 1003)
    let cleanBaseUrl = vpsVideoUrl.replace(/\/+$/, '');
    if (cleanBaseUrl.includes(':3100')) {
      cleanBaseUrl = cleanBaseUrl.replace(':3100', '/video');
    }
    if (cleanBaseUrl.includes('81.17.98.66')) {
      cleanBaseUrl = cleanBaseUrl.replace(/https?:\/\/81\.17\.98\.66(\/video)?/, 'https://evolution.nsnexus.com.br/video');
    }
    const targetEndpoint = cleanBaseUrl.endsWith('/render') ? cleanBaseUrl : `${cleanBaseUrl}/render`;
    const vpsRes = await fetch(targetEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${vpsSecret}`,
      },
      body: JSON.stringify({
        orderId: order.id || orderId,
        imageUrls: cleanUrls,
        audioUrl,
        title: `Homenagem - ${order.customerName || order.recipientName || order.id || orderId}`,
        // Vídeo normal de fotos não leva letra/texto (evita erros de frase); legenda fica só no karaokê.
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!vpsRes.ok) {
      const errText = await vpsRes.text().catch(() => '');
      console.error(`[VideoRender] VPS respondeu status ${vpsRes.status}: ${errText}`);
      return NextResponse.json({
        success: false,
        vpsEnabled: true,
        error: `Erro ao comunicar com a VPS de vídeo (HTTP ${vpsRes.status}): ${errText.slice(0, 150)}`,
      }, { status: 502 });
    }

    const vpsData = await vpsRes.json().catch(() => ({}));

    return NextResponse.json({
      success: true,
      vpsEnabled: true,
      message: 'Renderização enviada para a VPS com sucesso',
      orderId,
      details: vpsData,
    }, { status: 202 });

  } catch (err) {
    console.error('[VideoRender] Erro interno:', err);
    return NextResponse.json({ error: 'Erro interno ao acionar geração de vídeo.' }, { status: 500 });
  }
}
