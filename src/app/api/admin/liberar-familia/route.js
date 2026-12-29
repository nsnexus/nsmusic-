import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getOrder, updateOrder } from '@/lib/supabaseDb';
import { camposDoPacoteFamilia, motivoParaNaoLiberar } from '@/lib/liberarFamilia';

export const runtime = 'edge';

// Libera o Pacote Família de um cliente que pagou por fora. O valor é só registro para o
// faturamento, informado pelo admin; não gera cobrança. Não avisa o cliente (há botão para isso).
export async function POST(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {
    // Fora do runtime da Cloudflare (testes/dev): segue com process.env.
  }

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });

  const body = await req.json().catch(() => null);
  const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : '';
  const valor = body?.valorTotal;
  if (!orderId) return NextResponse.json({ error: 'orderId é obrigatório.' }, { status: 400 });
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0 || valor > 1000) {
    return NextResponse.json({ error: 'Informe quanto o cliente pagou.' }, { status: 400 });
  }

  try {
    const pedido = await getOrder(orderId, env);
    if (!pedido || pedido.deletedAt) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
    const motivo = motivoParaNaoLiberar(pedido);
    if (motivo) return NextResponse.json({ error: motivo }, { status: 409 });

    await updateOrder(pedido.id, camposDoPacoteFamilia(pedido, valor, new Date().toISOString()), env);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[admin/liberar-familia] Erro:', err?.message);
    return NextResponse.json({ error: 'Não consegui liberar o pacote. Tente de novo.' }, { status: 500 });
  }
}
