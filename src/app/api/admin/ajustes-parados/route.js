import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { listarAjustesParados, retomarAjuste, MAX_TENTATIVAS } from '@/lib/ajustesParados';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Ajustes pagos (48 h) que não viraram versão nova. GET lista; POST { txid } grava de novo na hora.
async function abrir(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return { resposta };
  const supabase = getSupabaseEdge(env);
  if (!supabase) return { resposta: NextResponse.json({ error: 'Banco indisponível.' }, { status: 503 }) };
  return { env, supabase };
}

export async function GET(req) {
  const { supabase, resposta } = await abrir(req);
  if (resposta) return resposta;
  try {
    const parados = await listarAjustesParados(supabase);
    return NextResponse.json({
      ok: true,
      ajustes: parados.map((p) => {
        const a = p.ajuste || p.pendente || {};
        const dePessoa = p.situacao === 'humano';
        return {
          txid: p.cobranca.txid,
          orderId: p.pedido.id,
          pedido: p.pedido.orderNumber || p.pedido.id,
          cliente: p.pedido.customerName,
          criadoEm: p.cobranca.created_at,
          oQuePediu: a.tipo === 'ritmo' ? `Ritmo: ${a.estilo || '?'}${a.clima ? ` (${a.clima})` : ''}` : a.tipo === 'voz' ? `Voz: ${a.voz || '?'}` : a.tipo === 'letra' ? `Letra: ${a.instrucao || 'nova versão'}` : null,
          motivo: p.motivo || null,
          podeRetomar: !dePessoa,
          automatico: !dePessoa && (p.estado?.tentativas || 0) < MAX_TENTATIVAS,
        };
      }),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[admin/ajustes-parados] Falha ao listar:', err?.message);
    return NextResponse.json({ error: 'Não consegui ler os ajustes agora.' }, { status: 500 });
  }
}

export async function POST(req) {
  const { env, supabase, resposta } = await abrir(req);
  if (resposta) return resposta;
  const corpo = await req.json().catch(() => ({}));
  const txid = String(corpo?.txid || '').trim();
  if (!/^[A-Za-z0-9]{26,35}$/.test(txid)) return NextResponse.json({ error: 'Ajuste inválido.' }, { status: 400 });
  try {
    // O pedido e o valor vêm da cobrança no banco, nunca do corpo da requisição.
    const alvo = (await listarAjustesParados(supabase)).find((p) => p.cobranca.txid === txid);
    if (!alvo || alvo.situacao === 'humano') return NextResponse.json({ error: 'Este ajuste já foi resolvido ou precisa ser feito pela página do pedido.' }, { status: 409 });
    const r = await retomarAjuste(alvo.cobranca.order_id, txid, Number(alvo.cobranca.expected_amount), env);
    if (!r.ok) return NextResponse.json({ error: 'A gravação não começou. Abra o pedido para ver o motivo.' }, { status: 502 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[admin/ajustes-parados] Falha ao retomar:', err?.message);
    return NextResponse.json({ error: 'Não consegui gravar de novo agora.' }, { status: 500 });
  }
}
