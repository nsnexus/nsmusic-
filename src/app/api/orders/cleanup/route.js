import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { runCleanup, cleanupStalePhotos } from '@/lib/limpezaPedidos';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

function readEnv(env, name) {
  return String((env && env[name]) || process.env[name] || '').trim();
}

async function authorize(req, env) {
  const expectedSecret = readEnv(env, 'CLEANUP_SECRET') || readEnv(env, 'RECONCILE_SECRET');
  if (expectedSecret) {
    const provided = req.headers.get('x-cleanup-secret') || req.headers.get('x-reconcile-secret') || '';
    if (provided === expectedSecret) return { ok: true, via: 'secret' };
  }

  const admin = await requireAdmin(req, env);
  if (admin.ok) return { ok: true, via: 'admin' };

  return { ok: false, status: admin.status || 401, error: admin.error || 'Não autorizado.' };
}

export async function GET(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const auth = await authorize(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const orders = await runCleanup(env, { dryRun: true });
  const photos = await cleanupStalePhotos(env, { dryRun: true }).catch((err) => {
    console.error('[cleanup] Falha inesperada na fase de fotos:', err.message);
    return { error: 'falha_inesperada' };
  });
  return NextResponse.json({ orders, photos });
}

export async function POST(req) {
  try {
    let env = {};
    try {
      const ctx = getRequestContext();
      if (ctx?.env) env = ctx.env;
    } catch (e) {}

    const auth = await authorize(req, env);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const dryRun = new URL(req.url).searchParams.get('dryRun') === 'true';
    const orders = await runCleanup(env, { dryRun });

    let photos;
    try {
      photos = await cleanupStalePhotos(env, { dryRun });
    } catch (err) {
      console.error('[cleanup] Falha inesperada na fase de fotos:', err.message);
      photos = { error: 'falha_inesperada' };
    }

    const result = { orders, photos };
    console.log('[cleanup] Resultado:', JSON.stringify(result));
    return NextResponse.json(result);
  } catch (error) {
    console.error('[cleanup] Erro geral:', error.message);
    return NextResponse.json({ error: 'Falha ao executar a limpeza.' }, { status: 500 });
  }
}
