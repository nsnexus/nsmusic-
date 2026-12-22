import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { normalizarConfigNfse } from '@/lib/nfse';

// Painel de notas fiscais (/admin/notas): configuração fiscal, fila e ações por nota.
// A emissão em si é do emissor da VPS (workers/nfse-emissor); esta rota só lê e ajusta a fila.

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

const COLUNAS_NOTA = 'id,order_id,valor,status,ambiente,serie,numero_dps,chave_acesso,numero_nfse,tomador_cpf,tomador_nome,erro,tentativas,proxima_tentativa_em,emitida_em,created_at';

function contexto() {
  try {
    const ctx = getRequestContext();
    return ctx?.env || {};
  } catch (e) {
    return {};
  }
}

export async function GET(req) {
  const env = contexto();
  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Banco indisponível.' }, { status: 503 });

  const url = new URL(req.url);
  const xmlId = url.searchParams.get('xml');
  if (xmlId) {
    if (!/^\d+$/.test(xmlId)) return NextResponse.json({ error: 'id inválido' }, { status: 400 });
    const { data, error } = await supabase.from('notas_fiscais').select('id,chave_acesso,xml_nfse').eq('id', xmlId).maybeSingle();
    if (error || !data?.xml_nfse) return NextResponse.json({ error: 'XML não encontrado.' }, { status: 404 });
    return new NextResponse(data.xml_nfse, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="NFSe-${data.chave_acesso || data.id}.xml"`,
      },
    });
  }

  const status = url.searchParams.get('status');
  let consulta = supabase.from('notas_fiscais').select(COLUNAS_NOTA).order('id', { ascending: false }).limit(200);
  if (status && /^[A-Z]+$/.test(status)) consulta = consulta.eq('status', status);

  const [{ data: config, error: erroConfig }, { data: notas, error: erroNotas }, { data: pendentes }, { data: comErro }] = await Promise.all([
    supabase.from('nfse_config').select('*').eq('id', 1).maybeSingle(),
    consulta,
    supabase.from('notas_fiscais').select('id').eq('status', 'PENDENTE').limit(1000),
    supabase.from('notas_fiscais').select('id').eq('status', 'ERRO').limit(1000),
  ]);
  if (erroConfig || erroNotas) {
    return NextResponse.json({ error: 'Não consegui ler as notas. A migração 20261207_notas_fiscais.sql já foi aplicada no Supabase?' }, { status: 500 });
  }
  return NextResponse.json({
    config,
    notas: notas || [],
    resumo: { pendentes: pendentes?.length || 0, comErro: comErro?.length || 0 },
  });
}

export async function POST(req) {
  const env = contexto();
  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Banco indisponível.' }, { status: 503 });

  const corpo = await req.json().catch(() => ({}));
  const acao = corpo?.acao;

  if (acao === 'salvar_config') {
    const { data: atual } = await supabase.from('nfse_config').select('*').eq('id', 1).maybeSingle();
    if (!atual) return NextResponse.json({ error: 'Configuração não encontrada. Aplique a migração 20261207_notas_fiscais.sql.' }, { status: 500 });
    const { campos, erros } = normalizarConfigNfse(corpo.config || {}, atual);
    if (erros.length) return NextResponse.json({ error: erros.join(' ') }, { status: 400 });
    const { error } = await supabase.from('nfse_config').eq('id', 1).update({ ...campos, updated_at: new Date().toISOString() });
    if (error) return NextResponse.json({ error: 'Não consegui salvar a configuração.' }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  const id = Number(corpo?.id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Nota inválida.' }, { status: 400 });

  if (acao === 'tentar_novamente') {
    // Só nota com erro volta para a fila. O emissor confere na Receita antes de reenviar.
    const { data, error } = await supabase.from('notas_fiscais').eq('id', id).eq('status', 'ERRO')
      .update({ status: 'PENDENTE', proxima_tentativa_em: null, tentativas: 0, updated_at: new Date().toISOString() })
      .select('id');
    if (error) return NextResponse.json({ error: 'Não consegui recolocar a nota na fila.' }, { status: 500 });
    if (Array.isArray(data) && data.length === 0) return NextResponse.json({ error: 'Só notas com erro podem ser reenviadas.' }, { status: 409 });
    return NextResponse.json({ ok: true });
  }

  if (acao === 'ignorar') {
    // Para venda que não deve ter nota (teste, cortesia). Nunca vale para nota já emitida.
    const { data, error } = await supabase.from('notas_fiscais').eq('id', id).in('status', ['ERRO', 'PENDENTE'])
      .update({ status: 'IGNORADA', updated_at: new Date().toISOString() })
      .select('id');
    if (error) return NextResponse.json({ error: 'Não consegui marcar a nota.' }, { status: 500 });
    if (Array.isArray(data) && data.length === 0) return NextResponse.json({ error: 'Só notas pendentes ou com erro podem ser ignoradas.' }, { status: 409 });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Ação desconhecida.' }, { status: 400 });
}
