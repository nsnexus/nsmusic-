import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getOrder, updateOrder } from '@/lib/supabaseDb';
import { ehMp3, caminhoMusicaManual, atualizacaoComMusicaManual, MAX_MUSICA_MANUAL_BYTES } from '@/lib/musicaManual';

export const runtime = 'edge';

// POST /api/admin/musica-manual?orderId=... — corpo: o arquivo MP3 (binário).
// Só admin. Grava no R2 e põe a música como versão ativa do pedido (ver src/lib/musicaManual.js).
export async function POST(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const orderId = String(new URL(req.url).searchParams.get('orderId') || '').trim();
  if (!orderId || !/^[A-Za-z0-9_-]+$/.test(orderId)) {
    return NextResponse.json({ error: 'orderId inválido.' }, { status: 400 });
  }

  const r2Bucket = env?.nsmusic_media;
  const r2PublicUrl = String(env?.R2_PUBLIC_URL || process.env.R2_PUBLIC_URL || '').trim();
  if (!r2Bucket || !r2PublicUrl) {
    return NextResponse.json({ error: 'Armazenamento R2 não configurado (nsmusic_media / R2_PUBLIC_URL).' }, { status: 503 });
  }

  if (Number(req.headers.get('content-length') || 0) > MAX_MUSICA_MANUAL_BYTES) {
    return NextResponse.json({ error: 'Arquivo maior que 25 MB.' }, { status: 413 });
  }

  const pedido = await getOrder(orderId, env).catch(() => null);
  if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });

  let buffer;
  try {
    buffer = await req.arrayBuffer();
  } catch (err) {
    console.warn('[admin/musica-manual] Falha ao ler o arquivo:', err?.message);
    return NextResponse.json({ error: 'Não recebi o arquivo. Tente de novo.' }, { status: 400 });
  }
  if (!buffer.byteLength) return NextResponse.json({ error: 'Arquivo vazio.' }, { status: 400 });
  if (buffer.byteLength > MAX_MUSICA_MANUAL_BYTES) return NextResponse.json({ error: 'Arquivo maior que 25 MB.' }, { status: 413 });
  if (!ehMp3(new Uint8Array(buffer, 0, Math.min(16, buffer.byteLength)))) {
    return NextResponse.json({ error: 'O arquivo não é um MP3.' }, { status: 400 });
  }

  const agora = new Date();
  const destino = caminhoMusicaManual(pedido.id || orderId, agora.getTime());
  try {
    await r2Bucket.put(destino, buffer, {
      httpMetadata: { contentType: 'audio/mpeg', cacheControl: 'public, max-age=31536000, immutable' },
    });
  } catch (err) {
    console.warn('[admin/musica-manual] Falha ao gravar no R2:', err?.message);
    return NextResponse.json({ error: 'Não consegui salvar o arquivo. Tente de novo.' }, { status: 500 });
  }

  const url = `${r2PublicUrl.replace(/\/$/, '')}/${destino}`;
  try {
    await updateOrder(pedido.id || orderId, atualizacaoComMusicaManual(pedido, url, agora), env);
  } catch (err) {
    console.warn('[admin/musica-manual] Falha ao atualizar o pedido:', err?.message);
    return NextResponse.json({ error: 'O arquivo subiu, mas não consegui ligar ao pedido. Tente de novo.' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, url });
}
