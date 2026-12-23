import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { obterPainel } from '@/lib/painelVendas';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Painel "Hoje / Mês até agora": devolve o último resultado guardado na hora e recalcula em segundo
// plano (src/lib/painelVendas.js). ?forcar=1 (botão Atualizar) espera a conta nova.
export async function GET(req) {
  let env = {};
  let cfCtx = null;
  try {
    const contexto = getRequestContext();
    if (contexto?.env) env = { ...contexto.env };
    cfCtx = contexto?.ctx || null;
  } catch { /* fora da Cloudflare */ }

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });

  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Banco de dados não configurado (SUPABASE_URL).' }, { status: 500 });

  try {
    const params = new URL(req.url).searchParams;
    const forcar = params.get('forcar') === '1';
    const somenteGuardado = params.get('cache') === '1';
    const painel = await obterPainel(env, supabase, {
      forcar,
      somenteGuardado,
      emSegundoPlano: (!somenteGuardado && cfCtx?.waitUntil) ? (p) => cfCtx.waitUntil(p) : undefined,
    });
    return NextResponse.json(painel, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const msg = String(e?.message || '');
    console.warn('[admin/vendas] Falha ao calcular:', msg.slice(0, 300));
    // Código curto para diagnóstico (sem texto do banco na resposta).
    const codigo = /timeout|abort/i.test(msg) ? 'banco_lento' : (msg.match(/HTTP (\d{3})/)?.[1] ? `banco_http_${msg.match(/HTTP (\d{3})/)[1]}` : 'erro_interno');
    return NextResponse.json({ error: 'Não foi possível carregar as vendas agora. Tente de novo em instantes.', codigo }, { status: 500 });
  }
}
