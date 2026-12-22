import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getSupabaseEdge } from '@/lib/supabase-edge';
import { obterMetricasDias, inicioDiaUtc, somarDias } from '@/lib/metricasDiarias';
import { gastoAnunciosComManual } from '@/lib/resumoDia';
import { fetchMetaHourlySpend, fetchTikTokHourlySpend, roasAcumuladoPorHora } from '@/lib/adsSpendHora';
import { diaSp } from '@/lib/relogioSp';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const IMPOSTO_META = 0.138; // só sobre a parte da conta em reais (igual ao card de plataformas e ao widget)

// ROAS geral do Dashboard: dia a dia no mês e, para hoje, acumulado hora a hora.
// ROAS = faturamento do dia (mesma conta do widget / metricas_diarias) ÷ gasto com anúncios
// (Meta + 13,8% sobre a parte em reais + TikTok + Google, com os lançamentos manuais).
export async function GET(req) {
  let env = {};
  try {
    const contexto = getRequestContext();
    if (contexto?.env) env = { ...contexto.env };
  } catch { /* fora da Cloudflare */ }

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });

  const supabase = getSupabaseEdge(env);
  if (!supabase) return NextResponse.json({ error: 'Banco não configurado.' }, { status: 500 });

  const agora = new Date();
  const hoje = diaSp(agora);
  const mesParam = new URL(req.url).searchParams.get('mes');
  const mes = /^\d{4}-\d{2}$/.test(mesParam || '') ? mesParam : hoje.slice(0, 7);
  const inicio = `${mes}-01`;
  const dias = [];
  for (let d = inicio; d.slice(0, 7) === mes && d <= hoje; d = somarDias(d, 1)) dias.push(d);
  if (dias.length === 0) return NextResponse.json({ ok: true, mes, dias: [], hoje: null });

  try {
    const ehMesAtual = mes === hoje.slice(0, 7);
    const pDeMes = inicioDiaUtc(inicio);
    const pAteMes = inicioDiaUtc(somarDias(dias[dias.length - 1], 1));

    // Caminho rápido: faturamento diário e horário direto das RPCs em `payments` (23 MB, ~0,5 s),
    // sem acionar obterMetricasDias() em `orders` (1,16 GB). Cai no modo antigo só se a RPC falhar.
    const buscarRpc = async () => {
      if (typeof supabase?.rpc !== 'function') return null;
      const [diaRes, horaRes] = await Promise.all([
        supabase.rpc('vendas_por_dia', { p_de: pDeMes, p_ate: pAteMes }, { timeout: 10000 }),
        ehMesAtual
          ? supabase.rpc('vendas_por_hora', { p_de: inicioDiaUtc(hoje), p_ate: inicioDiaUtc(somarDias(hoje, 1)) }, { timeout: 10000 })
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (diaRes.error || !Array.isArray(diaRes.data)) return null;
      const faturamentoPorDia = {};
      for (const l of diaRes.data) {
        const d = String(l?.dia || '').slice(0, 10);
        if (d) faturamentoPorDia[d] = r2(l.faturamento);
      }
      const receitaHora = ehMesAtual && !horaRes.error && Array.isArray(horaRes.data) && horaRes.data.length === 24
        ? horaRes.data.map(Number)
        : null;
      return { faturamentoPorDia, receitaHora };
    };

    const [rpcData, ads, horariaGasto] = await Promise.all([
      buscarRpc().catch((e) => {
        console.warn('[roas] RPCs indisponíveis, usando metricas_diarias:', e?.message);
        return null;
      }),
      gastoAnunciosComManual(env, supabase, inicio, dias[dias.length - 1]).catch((e) => {
        console.warn('[roas] Gasto com anúncios indisponível:', e?.message);
        return null;
      }),
      ehMesAtual
        ? Promise.all([fetchMetaHourlySpend(hoje, env), fetchTikTokHourlySpend(hoje, env)])
        : Promise.resolve(null),
    ]);

    let linhas = null;
    const pendentes = [];
    if (!rpcData || (ehMesAtual && !rpcData.receitaHora)) {
      linhas = await obterMetricasDias(supabase, dias, hoje, agora, { maxRecalculos: 2, pendentes, validadeHojeMs: 15 * 60 * 1000 });
    }

    const gastoDoDia = (dia) => {
      const meta = Number(ads?.meta?.byDate?.[dia]) || 0;
      const imposto = (Number(ads?.meta?.byDateTaxable?.[dia]) || 0) * IMPOSTO_META;
      return r2(meta + imposto + (Number(ads?.tiktok?.byDate?.[dia]) || 0) + (Number(ads?.google?.byDate?.[dia]) || 0));
    };

    const porDia = dias.map((dia) => {
      const faturamento = rpcData
        ? (rpcData.faturamentoPorDia[dia] ?? 0)
        : (linhas?.[dia] ? r2(linhas[dia].faturamento) : null);
      const gasto = ads ? gastoDoDia(dia) : null;
      return {
        dia,
        faturamento,
        gasto,
        roas: faturamento !== null && gasto > 0 ? r2(faturamento / gasto) : null,
      };
    });

    // Hoje, hora a hora (só quando o mês pedido é o atual).
    let horaria = null;
    const receitaHoje = rpcData?.receitaHora || (linhas?.[hoje]?.receita_hora || []).map(Number);
    if (ehMesAtual && horariaGasto && receitaHoje.length === 24) {
      const [meta, tiktok] = horariaGasto;
      const gastoHora = Array.from({ length: 24 }, (_, h) => (
        meta.porHora[h] + meta.tributavelPorHora[h] * IMPOSTO_META + tiktok.porHora[h]
      ));
      const horaAtual = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(agora));
      horaria = {
        dia: hoje,
        horas: roasAcumuladoPorHora(receitaHoje, gastoHora, horaAtual),
        metaOk: meta.ok,
        tiktokOk: tiktok.ok,
        // Google só tem total diário (manual): fica fora da curva por hora.
        googleForaDaCurva: (Number(ads?.google?.byDate?.[hoje]) || 0) > 0,
      };
    }

    return NextResponse.json({
      ok: true,
      mes,
      dias: porDia,
      horaria,
      anunciosOk: Boolean(ads),
      diasPendentes: pendentes.length,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.warn('[roas] Falha:', e?.message);
    return NextResponse.json({ error: 'Não foi possível calcular o ROAS agora.' }, { status: 503 });
  }
}
