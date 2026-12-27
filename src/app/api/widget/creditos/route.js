import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { lerSaldoKie } from '@/lib/saldoKie';
import { conferirChaveDoWidget } from '@/lib/widgetAuth';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Saldo da Kie para o widget do celular, que avisa o dono em 50 mil créditos (pedido de 27/12/2026).
// Separado do resumo do dia: não usa o banco, então responde mesmo com ele lento.
export async function GET(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = { ...ctx.env };
  } catch (e) { /* fora da Cloudflare */ }

  const acesso = conferirChaveDoWidget(req, env);
  if (!acesso.ok) return NextResponse.json({ error: acesso.error }, { status: acesso.status });
  try {
    return NextResponse.json({ ok: true, creditos: await lerSaldoKie(env) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.warn('[widget/creditos] Falha ao ler o saldo:', e?.message);
    return NextResponse.json({ error: 'Não foi possível ler o saldo da Kie agora.' }, { status: 503 });
  }
}
