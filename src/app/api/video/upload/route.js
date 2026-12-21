import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';

import { temAcessoVideo, jaTemVideoSalvo } from '@/lib/acessoVideo';

export const runtime = 'edge';

// Recebe o vídeo (Blob) que o navegador do cliente já renderizou (Canvas + MediaRecorder, ver
// src/lib/videoGenerator.js) e salva no bucket R2 (binding nsmusic_media) — 07/09/2026, mesmo motivo
// do áudio (src/lib/audioArchive.js): egress zero no R2 contra ~US$0,12/GB no Firebase Storage, e
// vídeo é o maior arquivo do produto. O SDK `firebase/storage` continua sendo o fallback (usado
// direto no navegador) se esta rota falhar ou o binding não estiver disponível no ambiente — nunca
// bloqueia a entrega do vídeo por causa da migração de destino.

const MIME_ALLOWLIST = ['video/mp4', 'video/mp4;codecs=h264', 'video/webm'];
const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB — bem acima do esperado (~1 Mbps * 3min ≈ 22 MB), sobra de segurança

export async function POST(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const r2Bucket = env?.nsmusic_media;
  const r2PublicUrl = String(env?.R2_PUBLIC_URL || process.env.R2_PUBLIC_URL || '').trim();
  if (!r2Bucket || !r2PublicUrl) {
    return NextResponse.json({ error: 'Armazenamento R2 não configurado neste ambiente.' }, { status: 503 });
  }

  const { searchParams } = new URL(req.url);
  const orderId = String(searchParams.get('orderId') || '').trim();
  const ext = String(searchParams.get('ext') || '').trim();
  const kind = String(searchParams.get('kind') || 'video').trim().toLowerCase();
  if (!orderId || !/^[A-Za-z0-9_-]+$/.test(orderId)) {
    return NextResponse.json({ error: 'orderId inválido.' }, { status: 400 });
  }
  if (!['mp4', 'webm'].includes(ext)) {
    return NextResponse.json({ error: 'Extensão de vídeo inválida.' }, { status: 400 });
  }
  if (!['video', 'karaoke', 'preview'].includes(kind)) {
    return NextResponse.json({ error: 'Tipo de vídeo inválido.' }, { status: 400 });
  }

  // Validação de autorização e posse (S08):
  // Impede upload anônimo de vídeo sobrescrevendo pedidos alheios sem pagamento.
  const { getOrder, updateOrder } = await import('@/lib/supabaseDb');
  const order = await getOrder(orderId, env);
  if (!order) {
    return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
  }

  const vpsSecret = String(env?.VPS_VIDEO_SECRET || process.env.VPS_VIDEO_SECRET || '').trim();
  const authHeader = String(req.headers.get('authorization') || '');
  const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  const hasValidVpsToken = Boolean(vpsSecret && bearerToken && bearerToken === vpsSecret);

  // 2ª música de um pedido com vídeo pago: o acesso vem do pedido original.
  const idPai = order.parentOrderId || order.extras?.parentOrderId || order.originalOrderId || order.extras?.originalOrderId;
  const pai = idPai && idPai !== orderId ? await getOrder(idPai, env).catch(() => null) : null;

  if (kind === 'karaoke') {
    const hasKaraokeAccess = hasValidVpsToken || Boolean(
      order.hasKaraokeAccess || order.karaokeAddonPaid || order.has_karaoke_access
      || order.extras?.hasKaraokeAccess || order.extras?.karaokeAddonPaid
      || pai?.hasKaraokeAccess || pai?.karaokeAddonPaid || pai?.has_karaoke_access
    );
    if (!hasKaraokeAccess) {
      console.warn('[video/upload] Recusado: pedido sem acesso a karaokê', orderId);
      return NextResponse.json({ error: 'O Vídeo Karaokê não está liberado neste pedido.' }, { status: 403 });
    }
  } else if (kind === 'preview') {
    if (!hasValidVpsToken) {
      console.warn('[video/upload] Recusado: upload de prévia não autorizado', orderId);
      return NextResponse.json({ error: 'Upload de prévia não autorizado.' }, { status: 403 });
    }
  } else {
    const hasVideoAccess = temAcessoVideo(order, pai) || await jaTemVideoSalvo(order, r2Bucket, r2PublicUrl);
    if (!hasVideoAccess) {
      console.warn('[video/upload] Recusado: pedido sem acesso a vídeo', orderId);
      return NextResponse.json({ error: 'O vídeo não está liberado neste pedido. Fale com o suporte no WhatsApp que a gente resolve.' }, { status: 403 });
    }
  }

  const contentType = req.headers.get('content-type') || '';
  const baseMime = contentType.split(';')[0].trim().toLowerCase();
  if (!['video/mp4', 'video/webm'].includes(baseMime)) {
    return NextResponse.json({ error: 'Tipo de arquivo não permitido.' }, { status: 400 });
  }

  const declaredLength = Number(req.headers.get('content-length') || 0);
  if (declaredLength > MAX_VIDEO_BYTES) {
    return NextResponse.json({ error: 'Vídeo excede o tamanho máximo permitido.' }, { status: 413 });
  }

  let buffer;
  try {
    buffer = await req.arrayBuffer();
  } catch (err) {
    console.warn('[video/upload] Falha ao ler o corpo da requisição:', err?.message);
    return NextResponse.json({ error: 'Falha ao receber o vídeo. Tente novamente.' }, { status: 400 });
  }

  if (buffer.byteLength === 0) {
    return NextResponse.json({ error: 'Vídeo vazio.' }, { status: 400 });
  }
  if (buffer.byteLength > MAX_VIDEO_BYTES) {
    return NextResponse.json({ error: 'Vídeo excede o tamanho máximo permitido.' }, { status: 413 });
  }

  // Nome versionado único para evitar sobrescrita destrutiva (S08)
  const timestamp = Date.now();
  const filePrefix = kind === 'karaoke' ? 'karaoke' : (kind === 'preview' ? 'preview' : 'video');
  const destPath = `videos/${orderId}/${filePrefix}_${timestamp}.${ext}`;
  try {
    await r2Bucket.put(destPath, buffer, { httpMetadata: { contentType } });
  } catch (err) {
    console.warn('[video/upload] Falha ao gravar no R2:', err?.message);
    return NextResponse.json({ error: 'Falha ao salvar o vídeo. Tente novamente.' }, { status: 500 });
  }

  const url = `${r2PublicUrl.replace(/\/$/, '')}/${destPath}`;

  // Atualiza a URL correspondente no banco com segurança sem misturar vídeo slideshow e karaokê
  if (kind === 'karaoke') {
    await updateOrder(orderId, {
      karaokeUrl: url,
      karaokeStatus: 'CONCLUIDO',
      karaokeProgress: 100,
      karaokeError: null,
      hasKaraokeAccess: true
    }, env).catch(err => {
      console.warn('[video/upload] Falha ao atualizar pedido com nova URL de karaokê:', err?.message);
    });
  } else if (kind === 'video') {
    await updateOrder(orderId, {
      videoUrl: url,
      videoStatus: 'CONCLUIDO',
      videoError: null,
      videoCreatedAt: new Date().toISOString()
    }, env).catch(err => {
      console.warn('[video/upload] Falha ao atualizar pedido com nova URL:', err?.message);
    });
  }

  return NextResponse.json({ url, bytes: buffer.byteLength });
}
