import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { lerFunilDoDia } from '@/lib/funilDia';
import { diaSp } from '@/lib/relogioSp';
import { conferirChaveDoWidget } from '@/lib/widgetAuth';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Músicas de hoje para o widget: principais, bônus e convertidas. Só totais, sem dado de cliente.
export async function GET(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = { ...ctx.env };
  } catch (e) { /* fora da Cloudflare */ }

  const acesso = conferirChaveDoWidget(req, env);
  if (!acesso.ok) return NextResponse.json({ error: acesso.error }, { status: acesso.status });

  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Banco de dados não configurado.' }, { status: 500 });
  try {
    return NextResponse.json({ ok: true, ...(await lerFunilDoDia(supabase, diaSp(new Date()))) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.warn('[widget/funil] Falha:', e?.message);
    const falta = e?.message === 'funil_nao_instalado';
    return NextResponse.json({ error: falta ? 'Falta instalar a função funil_dia no banco.' : 'Não foi possível contar as músicas agora.' }, { status: 503 });
  }
}
