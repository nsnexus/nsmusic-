import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { getOrder } from '@/lib/supabaseDb';
import { variacoesDoTelefone } from '@/lib/suporteHistorico';
import { pedidoDoClienteNaConversa } from '@/lib/atendimentoApp';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// App de atendimento, botão ⓘ de um ajuste pago no chat: o que o cliente pediu. O ajuste de letra
// grava o pedido do cliente (`instrucao`) desde 06/12/2026; para os anteriores, procura o que ele
// escreveu no chat de suporte nas horas antes de pagar.
export async function GET(req) {
  try {
    const { env, resposta } = await abrirRotaAdmin(req);
    if (resposta) return resposta;

    const url = new URL(req.url);
    const orderId = String(url.searchParams.get('orderId') || '').trim();
    const txid = String(url.searchParams.get('txid') || '').trim();
    if (!/^[A-Za-z0-9_-]{4,80}$/.test(orderId)) return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });

    const pedido = await getOrder(orderId, env);
    if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });

    const aplicados = Array.isArray(pedido.ajustesAplicados) ? pedido.ajustesAplicados.filter(Boolean) : [];
    const ajuste = (txid && aplicados.find((a) => a.txid === txid)) || aplicados.slice().reverse().find((a) => a.pagoEm);
    if (!ajuste) return NextResponse.json({ error: 'Esse pedido não tem ajuste pago.' }, { status: 404 });

    const base = {
      ok: true,
      tipo: ajuste.tipo || null,
      estilo: ajuste.estilo || null,
      clima: ajuste.clima || null,
      instrucao: ajuste.instrucao || null,
      pagoEm: ajuste.pagoEm || null,
      valor: Number(ajuste.valor) || null,
    };
    if (base.instrucao) return NextResponse.json(base, { headers: { 'Cache-Control': 'no-store' } });

    // Ajuste antigo: o que o cliente escreveu no chat (pelo pedido ou pelo WhatsApp dele).
    const supabase = getSupabaseEdge(env);
    let conversa = [];
    if (supabase && ajuste.pagoEm) {
      const desde = new Date(Date.parse(ajuste.pagoEm) - 24 * 3600000).toISOString();
      const telefones = variacoesDoTelefone(pedido.customerPhone);
      const filtro = [`order_id.eq.${pedido.id}`, ...(telefones.length ? [`customer_phone.in.(${telefones.join(',')})`] : [])].join(',');
      const { data, error } = await supabase.from('suporte_conversas')
        .select('mensagens,atualizado_em')
        .or(filtro)
        .gte('atualizado_em', desde)
        .order('atualizado_em', { ascending: false })
        .limit(6);
      if (error) console.warn('[admin/atendimento/ajuste] Falha ao ler a conversa:', error.message);
      else conversa = pedidoDoClienteNaConversa(data, ajuste.pagoEm);
    }
    return NextResponse.json({ ...base, conversa }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[admin/atendimento/ajuste] Erro inesperado:', err?.name, err?.message);
    return NextResponse.json({ error: 'Não consegui ler o ajuste. Tente de novo.' }, { status: 500 });
  }
}
