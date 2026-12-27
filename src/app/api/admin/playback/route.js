import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { refazerPlayback } from '@/lib/refazerPlayback';

export const runtime = 'edge';

// POST { orderId, acao: 'gerar' | 'liberar', audioUrl }: refaz o playback pelo painel.
export async function POST(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}
  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { orderId, acao, audioUrl } = await req.json().catch(() => ({}));
  if (!orderId || typeof orderId !== 'string') return NextResponse.json({ error: 'orderId obrigatório.' }, { status: 400 });
  try {
    const r = await refazerPlayback({ orderId, acao, audioUrl }, env);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ok: true, playbackStatus: r.playbackStatus });
  } catch (err) {
    console.warn('[admin/playback] Falha ao refazer:', err?.message);
    return NextResponse.json({ error: 'Não consegui refazer o playback agora.' }, { status: 500 });
  }
}
