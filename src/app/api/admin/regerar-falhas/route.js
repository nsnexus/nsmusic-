import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { mapSupabaseOrderToFirestore } from '@/lib/supabaseSync';
import { selecionarParaRegerar, payloadDoPedido, LIMITE_POR_VEZ } from '@/lib/regerarFalhas';
import { requestSunoGeneration } from '@/lib/suno';
import { registrarGeracao } from '@/lib/origemVersao';

export const runtime = 'edge';

// GET: quantos pedidos pagos falharam na geração nas últimas 24 h.
// POST: gera de novo até LIMITE_POR_VEZ deles (o painel chama de novo para o resto).
async function contexto(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}
  const auth = await requireAdmin(req, env);
  if (!auth.ok) return { erro: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  const supabase = getSupabaseEdge(env);
  if (!supabase) return { erro: NextResponse.json({ error: 'Banco indisponível.' }, { status: 503 }) };
  const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .not('suno_error', 'is', null)
    .is('deleted_at', null)
    .gte('updated_at', desde)
    .order('updated_at', { ascending: true })
    .limit(300);
  if (error) {
    console.warn('[admin/regerar-falhas] Falha ao ler pedidos:', error.message);
    return { erro: NextResponse.json({ error: 'Não consegui ler os pedidos agora.' }, { status: 500 }) };
  }
  const pedidos = selecionarParaRegerar((data || []).map(mapSupabaseOrderToFirestore));
  return { env, pedidos };
}

export async function GET(req) {
  const c = await contexto(req);
  if (c.erro) return c.erro;
  return NextResponse.json({ ok: true, total: c.pedidos.length }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req) {
  const c = await contexto(req);
  if (c.erro) return c.erro;
  const lote = c.pedidos.slice(0, LIMITE_POR_VEZ);
  let iniciados = 0;
  const falhas = [];
  for (const p of lote) {
    try {
      const r = await requestSunoGeneration({ orderId: p.id, ...payloadDoPedido(p) }, c.env);
      if (r?.ok) {
        iniciados += 1;
        await registrarGeracao(p.id, { taskId: r.taskId, por: 'painel', tipo: 'falha' }, c.env);
      }
      else falhas.push(p.orderNumber || p.id);
    } catch (err) {
      console.warn('[admin/regerar-falhas] Erro ao gerar:', err?.message);
      falhas.push(p.orderNumber || p.id);
    }
  }
  return NextResponse.json({ ok: true, iniciados, falharam: falhas.length, pedidosComFalha: falhas.slice(0, 10), restantes: Math.max(0, c.pedidos.length - lote.length) });
}
