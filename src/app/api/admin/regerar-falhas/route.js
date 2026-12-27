import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { mapSupabaseOrderToFirestore } from '@/lib/supabaseSync';
import { selecionarParaRegerar, selecionarPrevias, semOsDestaRodada, chaveCliente, payloadDoPedido, LIMITE_POR_VEZ } from '@/lib/regerarFalhas';
import { requestSunoGeneration } from '@/lib/suno';
import { registrarGeracao } from '@/lib/origemVersao';

export const runtime = 'edge';

// GET: quantos pedidos pagos, e quantas prévias de quem não pagou, falharam nas últimas 24 h.
// POST { grupo: 'pagos' | 'previas', inicio }: gera até LIMITE_POR_VEZ; o painel repete até acabar.
const PAGINA = 500;
const MAX_LINHAS = 4000;

/** Lê todas as páginas: com 1.005 falhas, o limite antigo de 300 escondia pedido pago. */
async function lerTudo(montar) {
  const linhas = [];
  for (let de = 0; de < MAX_LINHAS; de += PAGINA) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await montar().order('id', { ascending: true }).range(de, de + PAGINA - 1);
    if (error) throw new Error(error.message);
    linhas.push(...(data || []));
    if ((data || []).length < PAGINA) break;
  }
  return linhas;
}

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
  return { env, supabase };
}

async function lerFalhas(supabase) {
  const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const linhas = await lerTudo(() => supabase.from('orders').select('*')
    .not('suno_error', 'is', null).is('deleted_at', null)
    .or('audio_url.is.null,audio_url.eq.').gte('updated_at', desde));
  return linhas.map(mapSupabaseOrderToFirestore);
}

/** Clientes que já têm, desde ontem, algum pedido com música, gravando ou pago. */
async function clientesAtendidos(supabase) {
  const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const linhas = await lerTudo(() => supabase.from('orders').select('id,customer_phone').is('deleted_at', null).gte('created_at', desde)
    .or('audio_url.like.http*,production_status.eq.GERANDO_AUDIO,payment_status.in.(PAGO,PAGAMENTO_APROVADO)'));
  return new Set(linhas.map((l) => chaveCliente(l.customer_phone)).filter(Boolean));
}

const falhaDeLeitura = (err) => {
  console.warn('[admin/regerar-falhas] Falha ao ler pedidos:', err?.message);
  return NextResponse.json({ error: 'Não consegui ler os pedidos agora.' }, { status: 500 });
};

export async function GET(req) {
  const c = await contexto(req);
  if (c.erro) return c.erro;
  try {
    const falhas = await lerFalhas(c.supabase);
    const previas = falhas.length ? selecionarPrevias(falhas, await clientesAtendidos(c.supabase)) : [];
    return NextResponse.json({ ok: true, total: selecionarParaRegerar(falhas).length, previas: previas.length }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return falhaDeLeitura(err);
  }
}

export async function POST(req) {
  const c = await contexto(req);
  if (c.erro) return c.erro;
  const body = await req.json().catch(() => ({}));
  let fila;
  try {
    const falhas = await lerFalhas(c.supabase);
    fila = semOsDestaRodada(body?.grupo === 'previas'
      ? selecionarPrevias(falhas, await clientesAtendidos(c.supabase))
      : selecionarParaRegerar(falhas), body?.inicio);
  } catch (err) {
    return falhaDeLeitura(err);
  }
  const lote = fila.slice(0, LIMITE_POR_VEZ);
  let iniciados = 0;
  const falhas = [];
  const gerar = async (p) => {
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
  };
  // De 4 em 4: em fila, com o banco lento, 12 músicas podiam passar do tempo da Cloudflare.
  for (let i = 0; i < lote.length; i += 4) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(lote.slice(i, i + 4).map(gerar));
  }
  return NextResponse.json({ ok: true, iniciados, falharam: falhas.length, pedidosComFalha: falhas.slice(0, 10), restantes: Math.max(0, fila.length - lote.length) });
}
