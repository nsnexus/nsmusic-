import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { ajusteAindaGravando } from '@/lib/suporteChat';
import { consultarPixPorE2e, getChargeStatus, pedidoDaDescricaoDaCobranca } from '@/lib/efi';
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

  // ID do Pix (comprovante / pedido de devolução MED): pergunta à Efí qual cobrança recebeu esse Pix
  // e, pela cobrança, acha o pedido.
  let pix = null;
  let idDoPix = '';
  if (busca.tipo === 'pix') {
    try {
      pix = await consultarPixPorE2e(busca.valor, env);
    } catch (err) {
      console.warn('[admin/atendimento/buscar] Efí não respondeu à consulta do Pix:', err?.efiStatus || err?.name);
      return NextResponse.json({ error: 'A Efí não respondeu agora. Tente de novo em instantes.' }, { status: 502 });
    }
    if (!pix) {
      return NextResponse.json({ ok: true, tipo: 'pix', resultados: [], aviso: 'A Efí não encontrou esse ID de Pix nesta conta.' });
    }
    idDoPix = await pedidoDoTxid(supabase, pix.txid, env);
    if (!idDoPix) {
      return NextResponse.json({ ok: true, tipo: 'pix', pix, resultados: [], aviso: 'O Pix existe na Efí, mas não achei o pedido ligado a ele.' });
    }
  }

  try {
    let q = supabase.from('orders').select(COLUNAS_BUSCA)
      .is('deleted_at', null)
      .neq('production_status', 'CONFIG');
    const filtro = filtroDaBusca(busca);
    if (idDoPix) q = q.eq('id', idDoPix);
    else if (filtro) q = q.or(filtro);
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

    return NextResponse.json({ ok: true, tipo: busca.tipo, ...(pix ? { pix } : {}), resultados }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[admin/atendimento/buscar] Erro:', err?.message);
    return NextResponse.json({ error: 'A busca falhou. Tente de novo.' }, { status: 500 });
  }
}

// txid da cobrança → pedido: tabela das cobranças, depois a cobrança atual do pedido e, por último,
// a descrição que a própria cobrança guarda na Efí ("Pedido NS Music <id>").
async function pedidoDoTxid(supabase, txid, env) {
  if (!txid || !/^[A-Za-z0-9]{26,35}$/.test(txid)) return '';
  try {
    const r = await supabase.from('order_payment_intents').select('order_id').eq('txid', txid).limit(1);
    if (r.data?.[0]?.order_id) return String(r.data[0].order_id);
  } catch (e) { /* segue para a próxima forma */ }
  try {
    const r = await supabase.from('orders').select('id').eq('extras->>paymentIntentId', txid).limit(1);
    if (r.data?.[0]?.id) return String(r.data[0].id);
  } catch (e) { /* segue */ }
  try {
    const cob = await getChargeStatus(txid, env);
    return pedidoDaDescricaoDaCobranca(cob?.solicitacaoPagador);
  } catch (e) {
    return '';
  }
}
