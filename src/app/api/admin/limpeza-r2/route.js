import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { varrerArmazenamento } from '@/lib/limpezaR2';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Raio-x e faxina do R2 (ver src/lib/limpezaR2.js). Uma página de arquivos por chamada;
// o painel repete com `cursor` até voltar null. GET só simula; POST apaga e exige { confirmar: true }.
async function executar(req, { dryRun, cursor }) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });

  try {
    const r = await varrerArmazenamento(env?.nsmusic_media, getSupabaseEdge(env), { cursor, dryRun });
    return NextResponse.json({ ok: true, ...r }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const msg = String(e?.message || '');
    console.warn('[admin/limpeza-r2] Falha:', msg.slice(0, 300));
    const codigo = /R2/.test(msg) ? 'sem_r2' : /consulta de pedidos/.test(msg) ? 'banco' : /subrequest|too many/i.test(msg) ? 'limite_cloudflare' : 'erro_interno';
    return NextResponse.json({ error: 'Não foi possível varrer o armazenamento agora.', codigo }, { status: 500 });
  }
}

export async function GET(req) {
  const cursor = new URL(req.url).searchParams.get('cursor') || '';
  return executar(req, { dryRun: true, cursor });
}

export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  if (body?.confirmar !== true) {
    return NextResponse.json({ error: 'Confirmação obrigatória para apagar.' }, { status: 400 });
  }
  return executar(req, { dryRun: false, cursor: String(body?.cursor || '') });
}
