import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { cpfValido, mascararCpf, URL_CONSULTA_PUBLICA_NFSE } from '@/lib/nfse';

// CPF opcional na nota fiscal, informado pelo cliente na página de entrega.
//
// Autorização: como o resto de /entrega, o link do pedido funciona como chave (só o cliente o
// recebe). Para limitar o estrago de um link vazado: só aceita pedido PAGO, nunca devolve o CPF
// inteiro, e não troca o CPF depois que alguma nota do pedido já saiu.

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

const PAGO = ['PAGO', 'PAGAMENTO_APROVADO'];
const ID_PEDIDO = /^[A-Za-z0-9_-]{4,80}$/;

function contexto() {
  try {
    const ctx = getRequestContext();
    return ctx?.env || {};
  } catch (e) {
    return {};
  }
}

async function estadoDoPedido(supabase, orderId) {
  const [{ data: pedido }, { data: tomador }, { data: notas }, { data: config }] = await Promise.all([
    supabase.from('orders').select('id,payment_status,customer_name').eq('id', orderId).maybeSingle(),
    supabase.from('nfse_tomadores').select('cpf,nome').eq('order_id', orderId).maybeSingle(),
    supabase.from('notas_fiscais').select('status,numero_nfse,chave_acesso,emitida_em,valor').eq('order_id', orderId).order('id', { ascending: true }).limit(20),
    supabase.from('nfse_config').select('ativo,atraso_minutos').eq('id', 1).maybeSingle(),
  ]);
  return { pedido, tomador, notas: notas || [], config };
}

export async function GET(req) {
  const env = contexto();
  const orderId = new URL(req.url).searchParams.get('orderId') || '';
  if (!ID_PEDIDO.test(orderId)) return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ ativo: false });

  const { pedido, tomador, notas, config } = await estadoDoPedido(supabase, orderId);
  if (!pedido || !PAGO.includes(pedido.payment_status) || !config?.ativo) return NextResponse.json({ ativo: false });

  const emitidas = notas.filter((n) => n.status === 'EMITIDA');
  return NextResponse.json({
    ativo: true,
    cpf: tomador ? mascararCpf(tomador.cpf) : '',
    podeInformarCpf: emitidas.length === 0,
    esperaMinutos: config.atraso_minutos,
    consultaPublica: URL_CONSULTA_PUBLICA_NFSE,
    notas: emitidas.map((n) => ({ numero: n.numero_nfse, chave: n.chave_acesso, emitidaEm: n.emitida_em, valor: n.valor })),
  });
}

export async function POST(req) {
  const env = contexto();
  const corpo = await req.json().catch(() => ({}));
  const orderId = String(corpo?.orderId || '');
  const cpf = String(corpo?.cpf || '').replace(/\D/g, '');
  const nome = String(corpo?.nome || '').replace(/\s+/g, ' ').trim().slice(0, 150);
  if (!ID_PEDIDO.test(orderId)) return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  if (!cpfValido(cpf)) return NextResponse.json({ error: 'CPF inválido. Confira os números.' }, { status: 400 });
  if (nome.length < 2) return NextResponse.json({ error: 'Informe o nome completo para a nota.' }, { status: 400 });

  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Serviço indisponível. Tente em instantes.' }, { status: 503 });
  const { pedido, notas, config } = await estadoDoPedido(supabase, orderId);
  if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
  if (!PAGO.includes(pedido.payment_status)) return NextResponse.json({ error: 'A nota é emitida depois do pagamento.' }, { status: 409 });
  if (!config?.ativo) return NextResponse.json({ error: 'Emissão de nota indisponível no momento.' }, { status: 409 });
  if (notas.some((n) => n.status === 'EMITIDA' || n.status === 'EMITINDO')) {
    return NextResponse.json({ error: 'A nota deste pedido já foi emitida. Para mudar o CPF, fale com o suporte.' }, { status: 409 });
  }

  const agora = new Date().toISOString();
  const { error } = await supabase.from('nfse_tomadores').upsert(
    { order_id: orderId, cpf, nome, created_at: agora, updated_at: agora },
    { onConflict: 'order_id' },
  );
  if (error) {
    console.warn('[nfse/tomador] Falha ao gravar CPF da nota:', error.message?.slice(0, 120));
    return NextResponse.json({ error: 'Não consegui salvar agora. Tente de novo.' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, cpf: mascararCpf(cpf) });
}
