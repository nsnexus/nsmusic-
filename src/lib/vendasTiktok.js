// Vendas do TikTok dia a dia, para a tabela de investimento (TikTok Ads — Investimento Dia a Dia).
//
// A tabela lia o resumo pesado de metricas_diarias (todos os pedidos CRIADOS no dia). Com o banco
// lento o recálculo falhava e ficava a foto tirada no meio do dia: 2 vendas num dia, 97 no outro
// (22/12/2026). Aqui conta como o "Vendas por dia": só pedidos PAGOS, pelo paid_at (índice).
// Dia encerrado é contado uma vez e guardado em config `tiktok_vendas_dias`.
import { buscarPedidosDoIntervalo, diaFechadoValido } from './vendasPeriodo';
import { calcularFaturamentoPedido, getOrderPlatform } from './trafficSource';
import { diaSp } from './relogioSp';
import { somarDias } from './metricasDiarias';

export const CHAVE_TIKTOK_DIAS = 'tiktok_vendas_dias';
export const MAX_DIAS_POR_VEZ = 4;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Vendas e faturamento do TikTok no dia (pedidos já no relógio de Brasília). */
export function somarTiktokDoDia(pedidosSp, dia) {
  let vendas = 0;
  let faturamento = 0;
  for (const o of pedidosSp) {
    if (getOrderPlatform(o, pedidosSp) !== 'tiktok_ads') continue;
    const valor = calcularFaturamentoPedido(o, String(Number(dia.slice(8, 10))), dia.slice(0, 7));
    if (valor > 0) { vendas += 1; faturamento += valor; }
  }
  return { vendas, faturamento: r2(faturamento) };
}

async function lerGuardados(supabase) {
  const { data, error } = await supabase.from('config').select('valor').eq('chave', CHAVE_TIKTOK_DIAS).limit(1);
  if (error) throw new Error(error.message);
  const dias = data?.[0]?.valor?.dias;
  return dias && typeof dias === 'object' ? { ...dias } : {};
}

/**
 * Hoje e ontem são contados a cada chamada; os dias anteriores que faltam, `maxDias` por chamada
 * (os mais recentes primeiro). `pendentes` = dias ainda não contados: quem chama pede de novo.
 * @returns {Promise<{dias: Object<string,{vendas:number,faturamento:number}>, pendentes: string[]}>}
 */
export async function calcularTiktokDoMes(supabase, mes, agora = new Date(), { maxDias = MAX_DIAS_POR_VEZ } = {}) {
  const hoje = diaSp(agora);
  const ontem = somarDias(hoje, -1);
  const diasMes = [];
  for (let d = `${mes}-01`; d <= hoje && d.startsWith(mes); d = somarDias(d, 1)) diasMes.push(d);

  const guardados = await lerGuardados(supabase);
  const aoVivo = (d) => d === hoje || d === ontem;
  const faltando = diasMes.filter((d) => aoVivo(d) || !diaFechadoValido(guardados[d], d)).reverse();

  const dias = {};
  for (const d of diasMes) {
    if (!aoVivo(d) && diaFechadoValido(guardados[d], d)) {
      dias[d] = { vendas: guardados[d].vendas, faturamento: guardados[d].faturamento };
    }
  }

  let guardar = false;
  let antigos = 0;
  for (const d of faltando) {
    if (!aoVivo(d) && antigos >= maxDias) break;
    try {
      dias[d] = somarTiktokDoDia(await buscarPedidosDoIntervalo(supabase, d, d, { incluirTracking: true }), d);
    } catch (e) {
      console.warn(`[vendasTiktok] Não contou ${d} agora:`, e?.message);
      break; // banco ocupado: a próxima chamada continua
    }
    if (!aoVivo(d)) {
      antigos += 1;
      guardados[d] = { ...dias[d], calculadoEm: agora.toISOString() };
      guardar = true;
    }
  }

  if (guardar) {
    const { error } = await supabase.from('config').upsert({ chave: CHAVE_TIKTOK_DIAS, valor: { dias: guardados }, updated_at: agora.toISOString() });
    if (error) console.warn('[vendasTiktok] Não guardou os dias:', error.message);
  }

  return { dias, pendentes: diasMes.filter((d) => !dias[d]) };
}
