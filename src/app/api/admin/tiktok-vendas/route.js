import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { calcularTiktokDoMes } from '@/lib/vendasTiktok';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

export async function GET(req) {
  let env = {};
  try {
    const contexto = getRequestContext();
    if (contexto?.env) env = { ...contexto.env };
  } catch { /* fora da Cloudflare */ }

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });

  const mes = new URL(req.url).searchParams.get('mes') || '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
    return NextResponse.json({ error: 'Parâmetro mes inválido (use AAAA-MM).' }, { status: 400 });
  }
  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Supabase não configurado no servidor' }, { status: 503 });

  try {
    return NextResponse.json({ ok: true, mes, ...(await calcularTiktokDoMes(supabase, mes)) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.warn('[tiktok-vendas] Falha:', e?.message);
    return NextResponse.json({ error: 'Não foi possível contar as vendas agora.' }, { status: 503 });
  }
}
