import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { calcularVendas } from '@/lib/vendasPeriodo';
import { gastoAnunciosComManual } from '@/lib/resumoDia';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ANUNCIOS_TIMEOUT_MS = 8000;

// Gasto com anúncios (Meta com 13,8% de imposto sobre a parte em reais + TikTok + Google, com os
// lançamentos manuais), mesma conta do resumo do dia. Nunca segura as vendas: se a Meta demorar ou
// falhar, volta null e o painel mostra as vendas sem o lucro.
async function anunciosPorDia(env, supabase, since, until) {
  const ads = await Promise.race([
    gastoAnunciosComManual(env, supabase, since, until),
    new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ANUNCIOS_TIMEOUT_MS)),
  ]);
  const dia = (d) => r2((Number(ads?.meta?.byDate?.[d]) || 0)
    + (Number(ads?.meta?.byDateTaxable?.[d]) || 0) * 0.138
    + (Number(ads?.tiktok?.byDate?.[d]) || 0)
    + (Number(ads?.google?.byDate?.[d]) || 0));
  return dia;
}

export async function GET(req) {
  let env = {};
  try {
    const contexto = getRequestContext();
    if (contexto?.env) env = { ...contexto.env };
  } catch { /* fora da Cloudflare */ }

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });

  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Banco de dados não configurado (SUPABASE_URL).' }, { status: 500 });

  try {
    const vendas = await calcularVendas(supabase);
    const inicioMes = `${vendas.mes.mes}-01`;
    let anuncios = null;
    try {
      const porDia = await anunciosPorDia(env, supabase, inicioMes, vendas.hoje.dia);
      const hoje = porDia(vendas.hoje.dia);
      const mes = r2(vendas.mes.dias.reduce((a, d) => a + porDia(d.dia), 0));
      anuncios = {
        hoje, mes,
        lucroHoje: r2(vendas.hoje.faturamento - hoje),
        lucroMes: r2(vendas.mes.faturamento - mes),
      };
      vendas.mes.dias = vendas.mes.dias.map((d) => ({ ...d, anuncios: porDia(d.dia) }));
    } catch (e) {
      console.warn('[admin/vendas] Anúncios indisponíveis:', e?.message);
    }
    return NextResponse.json({ ...vendas, anuncios }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const msg = String(e?.message || '');
    console.warn('[admin/vendas] Falha ao calcular:', msg.slice(0, 300));
    // Código curto para diagnóstico (sem texto do banco na resposta).
    const codigo = /timeout|abort/i.test(msg) ? 'banco_lento' : (msg.match(/HTTP (\d{3})/)?.[1] ? `banco_http_${msg.match(/HTTP (\d{3})/)[1]}` : 'erro_interno');
    return NextResponse.json({ error: 'Não foi possível carregar as vendas agora. Tente de novo em instantes.', codigo }, { status: 500 });
  }
}
