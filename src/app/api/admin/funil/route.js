import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { lerFunilDoDia } from '@/lib/funilDia';
import { diaSp } from '@/lib/relogioSp';
import { requireAdmin } from '@/lib/auth';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Funil de um dia (?dia=AAAA-MM-DD): a tela soma vários dias pedindo um por vez, para não pesar no banco.
export async function GET(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = { ...ctx.env };
  } catch (e) { /* fora da Cloudflare */ }

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });

  const dia = new URL(req.url).searchParams.get('dia') || diaSp(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || Number.isNaN(Date.parse(dia))) return NextResponse.json({ error: 'Dia inválido.' }, { status: 400 });

  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Banco de dados não configurado.' }, { status: 500 });
  try {
    return NextResponse.json({ ok: true, ...(await lerFunilDoDia(supabase, dia)) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.warn('[admin/funil] Falha:', e?.message);
    const falta = e?.message === 'funil_nao_instalado';
    return NextResponse.json({ error: falta ? 'Falta instalar a função funil_dia no banco.' : 'Não foi possível contar as músicas agora.' }, { status: 503 });
  }
}
