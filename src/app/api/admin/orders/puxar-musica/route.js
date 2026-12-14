import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getOrder, updateOrder } from '@/lib/supabaseDb';
import { validarPuxarMusica, atualizacaoPuxarMusica, atualizacaoArquivarOrigem } from '@/lib/puxarMusica';

export const runtime = 'edge';

// POST /api/admin/orders/puxar-musica — { orderId, origem, substituir? }
// Só admin. Copia a música, a letra e o telefone (se faltar) do pedido `origem` (id ou NS-...) para
// `orderId` e arquiva o `origem`. Ver src/lib/puxarMusica.js.
export async function POST(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => ({}));
  const orderId = String(body?.orderId || '').trim();
  const origemRef = String(body?.origem || '').trim().toUpperCase().startsWith('NS-')
    ? String(body.origem).trim().toUpperCase()
    : String(body?.origem || '').trim();
  if (!/^[A-Za-z0-9_-]{6,60}$/.test(orderId)) return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  if (!/^[A-Za-z0-9_-]{6,60}$/.test(origemRef)) return NextResponse.json({ error: 'Digite o número do outro pedido (NS-...).' }, { status: 400 });

  const [destino, origem] = await Promise.all([
    getOrder(orderId, env).catch(() => null),
    getOrder(origemRef, env).catch(() => null),
  ]);
  const v = validarPuxarMusica(destino, origem, { substituir: body?.substituir === true });
  if (!v.ok) return NextResponse.json({ error: v.error, precisaSubstituir: Boolean(v.precisaSubstituir) }, { status: v.status });

  const agora = new Date();
  try {
    await updateOrder(destino.id, atualizacaoPuxarMusica(destino, origem, agora), env);
  } catch (err) {
    console.warn('[admin/puxar-musica] Falha ao gravar a música no pedido:', err?.message);
    return NextResponse.json({ error: 'Não consegui copiar a música. Nada foi alterado no outro pedido.' }, { status: 500 });
  }

  let arquivado = true;
  try {
    // Não usa softDeleteOrder: ele marcaria a tarefa da Kie como DELETED, e agora essa mesma tarefa
    // (sunoTaskId) é a música do pedido de destino.
    await updateOrder(origem.id, atualizacaoArquivarOrigem(destino, agora), env);
  } catch (err) {
    arquivado = false;
    console.warn('[admin/puxar-musica] Música copiada, mas falhou ao arquivar o outro pedido:', err?.message);
  }

  return NextResponse.json({
    ok: true,
    origem: origem.orderNumber || origem.id,
    arquivado,
    aviso: arquivado ? null : 'A música foi copiada, mas o outro pedido não foi arquivado. Exclua ele pelo painel.',
  });
}
