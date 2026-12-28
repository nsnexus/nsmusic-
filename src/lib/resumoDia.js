// Resumo do dia para o widget da tela inicial (app Android "NS Music Widget"), com as mesmas
// contas do Dashboard (ver calcularResumoDia). Tudo no fuso de Brasília.
import { getSupabaseEdge } from './supabase-edge';
import { getConsolidatedAdsSpend } from './adsSpend';
import { calcularRitmoDeAgregados } from './ritmoVendas';
import { obterMetricasDias, linhasParaRitmo, somarDias } from './metricasDiarias';
import { DESLOCAMENTO_SP_MS, diaSp, paraRelogioSp } from './relogioSp';
import { calcularVendas } from './vendasPeriodo';
import { custosDeHoje } from './custosDoDia';
import { ptaxPorDia, custoKiePorGeracao, KIE_VALOR_GUARDADO } from './dolarCartao';

export { diaSp, paraRelogioSp };

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Credenciais da Meta salvas no Supabase (fallback quando não estão no env do Pages). */
export async function carregarCredenciaisMeta(supabase, env) {
  if (!supabase) return env;
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', 'meta_ads_config').maybeSingle();
    const v = data?.valor;
    if (v && typeof v === 'object') {
      for (const k of ['META_AD_ACCOUNT_ID', 'META_MARKETING_ACCESS_TOKEN', 'META_MARKETING_ACCESS_TOKEN_2']) {
        if (v[k]) env[k] = v[k];
      }
    }
  } catch (e) {
    console.warn('[resumoDia] Aviso ao carregar meta_ads_config:', e?.message);
  }
  return env;
}

/** Aplica os gastos lançados à mão (config manual_ads_spend, chave "canal_AAAA-MM-DD") sobre os da API. */
export function aplicarGastosManuais(spendData, manual, since, until) {
  if (!manual || typeof manual !== 'object') return spendData;
  for (const [key, val] of Object.entries(manual)) {
    const i = key.lastIndexOf('_');
    if (i === -1) continue;
    let canal = key.slice(0, i).toLowerCase();
    const dataStr = key.slice(i + 1);
    if (canal.includes('tiktok')) canal = 'tiktok';
    else if (canal.includes('meta') || canal.includes('facebook')) canal = 'meta';
    else if (canal.includes('google')) canal = 'google';
    else continue;
    if (dataStr < since || dataStr > until) continue;
    if (!spendData[canal]) spendData[canal] = { ok: true, byDate: {}, total: 0 };
    if (!spendData[canal].byDate) spendData[canal].byDate = {};
    spendData[canal].byDate[dataStr] = Number(val) || 0;
    spendData[canal].ok = true;
  }
  for (const canal of ['meta', 'tiktok', 'google']) {
    const byDate = spendData[canal]?.byDate;
    if (byDate) spendData[canal].total = r2(Object.values(byDate).reduce((a, v) => a + (Number(v) || 0), 0));
  }
  return spendData;
}

export async function gastoAnunciosComManual(env, supabase, since, until) {
  await carregarCredenciaisMeta(supabase, env);
  const spendData = await getConsolidatedAdsSpend({ since, until }, env);
  if (supabase) {
    try {
      const { data } = await supabase.from('config').select('valor').eq('chave', 'manual_ads_spend').maybeSingle();
      aplicarGastosManuais(spendData, data?.valor, since, until);
    } catch (e) {
      console.warn('[resumoDia] Aviso ao mesclar gastos manuais:', e?.message);
    }
  }
  return spendData;
}

/**
 * Resumo do dia com as MESMAS contas do Dashboard, lendo a tabela metricas_diarias:
 *  - faturamento, vendas, Kie e WhatsApp: linha de hoje (card "Faturamento e Lucro por Plataforma");
 *  - anúncios: Meta (+13,8% de imposto sobre a parte em reais) + TikTok + Google, com ajustes manuais;
 *  - lucro = faturamento − anúncios − Kie − WhatsApp;
 *  - ritmo: card "Ritmo de vendas" — hoje × média dos 7 dias anteriores (curvas guardadas na tabela).
 */
export async function calcularResumoDia(envOriginal = {}, agora = new Date()) {
  const env = { ...envOriginal };
  const supabase = getSupabaseEdge(env);
  if (!supabase) throw new Error('Supabase não configurado');

  const dia = diaSp(agora);
  const dias = [dia, ...Array.from({ length: 7 }, (_, i) => somarDias(dia, -(i + 1)))];

  // Faturamento e vendas de HOJE vêm ao vivo dos pedidos pagos (calcularVendas). Recalcular a linha
  // de hoje em metricas_diarias estoura o tempo limite com o movimento alto, e o widget ficava
  // parado no último cálculo que deu certo (30/11/2026: "às 09:48" à noite). A tabela continua
  // servindo para os 7 dias anteriores (dias fechados) e para os custos de Kie/WhatsApp de hoje.
  const [linhas, ads, aoVivo] = await Promise.all([
    // Só os 7 dias anteriores (fechados): nunca recalcula hoje, que é a conta que estoura o tempo.
    obterMetricasDias(supabase, dias.slice(1), dia, agora),
    gastoAnunciosComManual(env, supabase, dia, dia).catch((e) => { console.warn('[resumoDia] Anúncios indisponíveis:', e?.message); return null; }),
    calcularVendas(supabase, agora, { maxDiasFechados: 0 }), // o widget só usa hoje
  ]);
  // Custos de Kie/WhatsApp de hoje: última linha guardada, sem recalcular; se for velha ou não
  // existir, estima pela média dos dias anteriores (custosDoDia.js), igual ao painel "Hoje".
  let guardadaHoje = {};
  try {
    const { data } = await supabase.from('metricas_diarias').select('dia,gasto_kie,gasto_whatsapp,calculado_em').eq('dia', dia).limit(1);
    guardadaHoje = data?.[0] || {};
  } catch (e) {
    console.warn('[resumoDia] Custos de hoje indisponíveis:', e?.message);
  }
  const custos = custosDeHoje(guardadaHoje, Object.values(linhas).filter((l) => l.dia !== dia), aoVivo.hoje.vendas, agora) || {};
  const hoje = { ...custos, faturamento: aoVivo.hoje.faturamento, vendas: aoVivo.hoje.vendas };

  const metaBase = Number(ads?.meta?.byDate?.[dia]) || 0;
  const metaImposto = r2((Number(ads?.meta?.byDateTaxable?.[dia]) || 0) * 0.138);
  const anuncios = r2(metaBase + metaImposto + (Number(ads?.tiktok?.byDate?.[dia]) || 0) + (Number(ads?.google?.byDate?.[dia]) || 0));
  const kie = r2(((Number(hoje.gasto_kie) || 0) / KIE_VALOR_GUARDADO) * custoKiePorGeracao((await ptaxPorDia(dia, dia))(dia)));
  const whatsapp = r2(hoje.gasto_whatsapp);
  const faturamento = r2(hoje.faturamento);
  const lucro = r2(faturamento - anuncios - kie - whatsapp);

  const pace = calcularRitmoDeAgregados(linhasParaRitmo(linhas), {
    daysLimit: 7,
    referenceDate: new Date(agora.getTime() - DESLOCAMENTO_SP_MS),
  });
  // A média "até este horário" vem dos dias anteriores; o "hoje" do ritmo é o número ao vivo.
  const ritmoAoVivo = (atual, mediaAteAgora, mediaPorHora) => {
    const media = Number(mediaAteAgora) || 0;
    if (media <= 0) return { percentual: 0, projecao: atual };
    const razao = atual / media;
    const resto = (Array.isArray(mediaPorHora) ? mediaPorHora : []).slice((pace.currentHour ?? 23) + 1)
      .reduce((a, v) => a + (Number(v) || 0), 0);
    return { percentual: ((atual - media) / media) * 100, projecao: atual + resto * razao };
  };
  const ritmoFat = ritmoAoVivo(faturamento, pace.avgRevenueAtCurrentHour, pace.avgHourlyRevenue);
  const ritmoVendas = ritmoAoVivo(Number(hoje.vendas) || 0, pace.avgPaidAtCurrentHour, pace.avgHourlyPaid);

  return {
    ok: true,
    dia,
    atualizadoEm: agora.toISOString(),
    faturamento,
    vendas: Number(hoje.vendas) || 0,
    lucro,
    despesas: { anuncios, kie, whatsapp, total: r2(anuncios + kie + whatsapp), anunciosOk: Boolean(ads) },
    ticketMedio: hoje.vendas ? r2(faturamento / hoje.vendas) : 0,
    ritmo: {
      percentualVsMedia: Math.round(ritmoFat.percentual),
      vendasVsMediaPercentual: Math.round(ritmoVendas.percentual),
      mediaAteAgora: r2(pace.avgRevenueAtCurrentHour),
      projecaoFaturamento: r2(ritmoFat.projecao),
      projecaoVendas: Math.round(ritmoVendas.projecao),
      diasNaMedia: pace.daysAveragedCount || 0,
    },
  };
}
