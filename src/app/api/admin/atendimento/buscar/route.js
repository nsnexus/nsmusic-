import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { ajusteAindaGravando } from '@/lib/suporteChat';
import {
  COLUNAS_BUSCA, LIMITE_RESULTADOS, classificarBusca, filtroDaBusca, pedidoDaLinha, agruparResultados, resumirPedido,
} from '@/lib/atendimentoApp';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Busca do app de atendimento: número do pedido, telefone ou nome → cartões prontos para a tela.
// Sem termo: os últimos pedidos pagos.
export async function GET(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;

  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Banco de dados não configurado.' }, { status: 500 });

  const busca = classificarBusca(new URL(req.url).searchParams.get('q'));
  if (busca.tipo === 'curto') {
    return NextResponse.json({ ok: true, tipo: busca.tipo, resultados: [] });
  }

  try {
    let q = supabase.from('orders').select(COLUNAS_BUSCA)
      .is('deleted_at', null)
      .neq('production_status', 'CONFIG');
    const filtro = filtroDaBusca(busca);
    if (filtro) q = q.or(filtro);
    else q = q.in('payment_status', ['PAGO', 'PAGAMENTO_APROVADO']);
    const { data, error } = await q.order('created_at', { ascending: false }).limit(LIMITE_RESULTADOS);
    if (error) throw new Error(error.message || 'falha na busca');

    const pedidos = (Array.isArray(data) ? data : [])
      .filter((r) => r?.id && !String(r.id).startsWith('session_') && !String(r.id).startsWith('config_'))
      .map(pedidoDaLinha)
      .filter(Boolean);

    // Bônus de 2ª geração não costumam bater na busca (outro número de pedido): uma consulta só
    // pelos filhos dos pedidos achados.
    const refs = pedidos.flatMap((p) => [p.id, p.orderNumber]).filter((r) => r && /^[A-Za-z0-9_-]+$/.test(r)).slice(0, 40);
    let filhos = [];
    if (refs.length > 0) {
      // O bônus nasce depois do principal: limitar pela data do pedido mais antigo achado faz o banco
      // olhar só esse intervalo (pelo índice de created_at) em vez de varrer a tabela inteira pelo
      // campo do JSON — era isso que deixava a lista inicial "Buscando…" sem fim.
      const maisAntigo = pedidos.map((p) => p.createdAt).filter(Boolean).sort()[0];
      let qFilhos = supabase.from('orders').select(COLUNAS_BUSCA)
        .is('deleted_at', null)
        .or(refs.map((ref) => `extras->>parentOrderId.eq.${ref}`).join(','));
      if (maisAntigo) qFilhos = qFilhos.gte('created_at', maisAntigo);
      const r = await qFilhos.limit(40);
      if (!r.error && Array.isArray(r.data)) filhos = r.data.map(pedidoDaLinha).filter(Boolean);
    }

    const agora = Date.now();
    const resultados = agruparResultados(pedidos, filhos).map(({ principal, bonus }) => resumirPedido(principal, {
      bonus,
      ajuste: ajusteAindaGravando(principal, agora),
    }));

    return NextResponse.json({ ok: true, tipo: busca.tipo, resultados }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[admin/atendimento/buscar] Erro:', err?.message);
    return NextResponse.json({ error: 'A busca falhou. Tente de novo.' }, { status: 500 });
  }
}
