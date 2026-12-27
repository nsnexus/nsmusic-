import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { calcularResumoDia } from '@/lib/resumoDia';
import { conferirChaveDoWidget } from '@/lib/widgetAuth';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Números do dia para o widget da tela inicial (app Android "NS Music Widget").
// Só leitura de totais agregados (sem nome, telefone ou pedido). Autenticado pela chave
// WIDGET_TOKEN, enviada no cabeçalho Authorization: Bearer <chave>.

export async function GET(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = { ...ctx.env };
  } catch (e) { /* fora da Cloudflare */ }

  const acesso = conferirChaveDoWidget(req, env);
  if (!acesso.ok) return NextResponse.json({ error: acesso.error }, { status: acesso.status });

  try {
    const resumo = await calcularResumoDia(env);
    return NextResponse.json(resumo, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.warn('[widget/resumo] Falha ao calcular:', e?.name);
    return NextResponse.json({ error: 'Não foi possível calcular o resumo agora.' }, { status: 503 });
  }
}
