// Vendas do dia e acumulado do mês para o Dashboard (pedido do dono, 30/11/2026: "preciso que meu
// dashboard funcione... quero ver os dados do dia e acumulado do mês").
//
// O "Como está o dia" lia a tabela metricas_diarias, recalculada a partir de TODOS os pedidos
// criados no dia (pagos ou não, milhares). Com o movimento alto, o recálculo passava do tempo
// limite da Cloudflare e o painel mostrava a última linha guardada, de horas antes (ex.: 14 vendas
// às 16h). Aqui os dias recentes são contados só com pedidos PAGOS (índice de paid_at) e os dias
// fechados vêm da tabela. Mesmo valor por pedido do resto do painel: calcularFaturamentoPedido.
import { mapearPedidoRelatorio } from './pedidosRelatorio';
import { calcularFaturamentoPedido } from './trafficSource';
import { paraRelogioSp, diaSp } from './relogioSp';
import { inicioDiaUtc, somarDias } from './metricasDiarias';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const PAGINA = 500;
const MAX_PAGINAS = 80; // 40 mil pedidos pagos no mês: muito acima do movimento atual.

// Projeção mínima para faturamento/vendas: omite UTMs, cliques, WhatsApp, áudio e produção
// que deixavam cada página em 50 extrações JSONB e estouravam o timeout de 8 s do Postgres.
const CAMPOS_TRACKING_VENDAS = [
  'ttclid', 'fbclid', 'gclid', 'utmSource', 'utmMedium', 'utmCampaign', 'utmContent', 'utmTerm',
  'trafficSource', 'platform', 'referrer', 'userAgent',
];
const CAMPOS_EXTRAS_VENDAS = [
  'isSecondGeneration', 'origem', 'paidSku', 'parentOrderId', 'paidAmount', 'paymentIntentSku',
  'videoAddonPaid', 'videoPaidAt', 'videoPaidAmount', 'videoPaymentId',
  'cartaAddonPaid', 'cartaPaidAt', 'cartaPaidAmount', 'cartaPaymentId',
  'retrospectivaAddonPaid', 'retrospectivaPaidAt', 'retrospectivaPaidAmount', 'retrospectivaPaymentId',
  'playbackAddonPaid', 'playbackPaidAt', 'playbackPaidAmount', 'playbackPaymentId',
  'karaokeAddonPaid', 'karaokePaidAt', 'karaokePaidAmount', 'karaokePaymentId',
  'paymentId', 'paymentIntentId', 'paymentMethod', 'paymentGateway', 'stripeSessionId',
  'customVoicePaymentId', 'secondSongPaymentId', 'country', 'currency', 'usPackageSku',
];
const COLUNAS_BASE_VENDAS = [
  'id', 'order_number', 'payment_status', 'paid_at', 'created_at',
  'has_video_access', 'has_carta_access', 'has_playback_access', 'has_retrospectiva_access', 'has_karaoke_access',
  ...CAMPOS_EXTRAS_VENDAS.map((k) => `x_${k}:extras->${k}`),
];
const COLUNAS_LEVES_VENDAS = COLUNAS_BASE_VENDAS.join(',');
const COLUNAS_LEVES_VENDAS_TRACKING = [
  ...COLUNAS_BASE_VENDAS,
  ...CAMPOS_TRACKING_VENDAS.map((k) => `x_${k}:extras->${k}`),
].join(',');

async function buscarTudo(montar) {
  const out = [];
  for (let p = 0; p < MAX_PAGINAS; p += 1) {
    let { data, error } = await montar().range(p * PAGINA, p * PAGINA + PAGINA - 1);
    // Banco ocupado: uma nova tentativa antes de desistir.
    if (error) ({ data, error } = await montar().range(p * PAGINA, p * PAGINA + PAGINA - 1));
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    out.push(...data);
    if (data.length < PAGINA) break;
  }
  return out;
}

function remontarPedidoVendas(row, incluirTracking = false) {
  const extras = (row.extras && typeof row.extras === 'object') ? { ...row.extras } : {};
  const campos = incluirTracking ? [...CAMPOS_EXTRAS_VENDAS, ...CAMPOS_TRACKING_VENDAS] : CAMPOS_EXTRAS_VENDAS;
  for (const k of campos) {
    const v = row[`x_${k}`];
    if (v !== undefined && v !== null) extras[k] = v;
  }
  const mapped = mapearPedidoRelatorio({ ...row, extras });
  return {
    ...mapped,
    paymentId: extras.paymentId ?? mapped.paymentId ?? null,
    paymentIntentId: extras.paymentIntentId ?? mapped.paymentIntentId ?? null,
    paymentMethod: extras.paymentMethod ?? mapped.paymentMethod ?? null,
    paymentGateway: extras.paymentGateway ?? mapped.paymentGateway ?? null,
    stripeSessionId: extras.stripeSessionId ?? mapped.stripeSessionId ?? null,
    secondSongPaymentId: extras.secondSongPaymentId ?? mapped.secondSongPaymentId ?? null,
    country: extras.country ?? mapped.country ?? null,
    currency: extras.currency ?? mapped.currency ?? null,
    usPackageSku: extras.usPackageSku ?? mapped.usPackageSku ?? null,
  };
}

const CAMPOS_DATA_PAGAMENTO = ['paidAt', 'videoPaidAt', 'cartaPaidAt', 'retrospectivaPaidAt', 'playbackPaidAt', 'karaokePaidAt', 'createdAt'];

/**
 * Soma faturamento e vendas por dia (fuso de Brasília) de pedidos já convertidos para o relógio de SP.
 * Uma "venda" é um pedido com valor pago naquele dia (mesma regra do card por plataforma).
 * @returns {Object<string,{faturamento:number,vendas:number}>}
 */
export function somarPorDia(pedidosSp, mes) {
  const porDia = {};
  for (const o of pedidosSp) {
    const dias = new Set();
    for (const campo of CAMPOS_DATA_PAGAMENTO) {
      const d = String(o?.[campo] || '').slice(0, 10);
      if (d.startsWith(mes)) dias.add(d);
    }
    for (const dia of dias) {
      const valor = calcularFaturamentoPedido(o, String(Number(dia.slice(8, 10))), mes);
      if (valor > 0) {
        if (!porDia[dia]) porDia[dia] = { faturamento: 0, vendas: 0 };
        porDia[dia].faturamento += valor;
        porDia[dia].vendas += 1;
      }
    }
  }
  for (const v of Object.values(porDia)) v.faturamento = r2(v.faturamento);
  return porDia;
}

/**
 * Pedidos que podem ter faturamento entre os dias `de` e `ate` (inclusive, AAAA-MM-DD de Brasília):
 * pagos nesse intervalo + recentes com add-on (pago em outro dia).
 */
export async function buscarPedidosDoIntervalo(supabase, de, ate, { incluirTracking = false } = {}) {
  const inicio = inicioDiaUtc(de);
  const fim = inicioDiaUtc(somarDias(ate, 1));
  const desdeAddon = inicioDiaUtc(somarDias(de, -12));
  const colunas = incluirTracking ? COLUNAS_LEVES_VENDAS_TRACKING : COLUNAS_LEVES_VENDAS;

  const [pagos, comAddon] = await Promise.all([
    buscarTudo(() => supabase.from('orders').select(colunas)
      .is('deleted_at', null)
      .in('payment_status', ['PAGO', 'PAGAMENTO_APROVADO'])
      .gte('paid_at', inicio).lt('paid_at', fim)
      .order('paid_at', { ascending: true }).order('id', { ascending: true })),
    buscarTudo(() => supabase.from('orders').select(colunas)
      .is('deleted_at', null)
      .gte('created_at', desdeAddon).lt('created_at', fim)
      // Ordenar por updated_at faz o Postgres usar o índice parcial idx_orders_addons_updated_at
      // (488 kB) em vez de varrer 12 dias de pedidos pelo índice de created_at.
      .gte('updated_at', inicio)
      .or('has_video_access.is.true,has_carta_access.is.true,has_playback_access.is.true,has_retrospectiva_access.is.true,has_karaoke_access.is.true')
      .order('updated_at', { ascending: true }).order('id', { ascending: true })),
  ]);
  const porId = new Map();
  for (const row of [...pagos, ...comAddon]) porId.set(row.id, row);
  return [...porId.values()].map((row) => paraRelogioSp(remontarPedidoVendas(row, incluirTracking)));
}

// Dias FECHADOS do painel: contados uma vez, com a MESMA conta de hoje/ontem (pedidos pagos pelo
// paid_at), e guardados em config `painel_vendas_dias`. Antes vinham da metricas_diarias, que tem
// outra conta (pedidos criados no dia) e linhas gravadas pela metade: o painel mostrava 01/12 com
// 0 vendas e 04/12 com 28, enquanto os dias vizinhos tinham ~1.000 (08/12/2026).
export const CHAVE_DIAS_FECHADOS = 'painel_vendas_dias';
// Dias fechados contados por chamada (cada um é uma consulta pequena, pelo índice de paid_at).
export const MAX_DIAS_FECHADOS_POR_VEZ = 2;
const HORA_MS = 3600 * 1000;

/** O número guardado de um dia só vale se foi contado depois que o dia acabou (com 1 h de folga). */
export function diaFechadoValido(item, dia) {
  const calc = Date.parse(item?.calculadoEm || '');
  if (Number.isNaN(calc)) return false;
  return calc >= Date.parse(inicioDiaUtc(somarDias(dia, 1))) + HORA_MS;
}

async function lerDiasFechados(supabase) {
  try {
    const { data, error } = await supabase.from('config').select('valor').eq('chave', CHAVE_DIAS_FECHADOS).limit(1);
    if (error) return {};
    const dias = data?.[0]?.valor?.dias;
    return dias && typeof dias === 'object' ? { ...dias } : {};
  } catch {
    return {};
  }
}

async function guardarDiasFechados(supabase, dias, agora) {
  // Só os últimos ~2 meses: o painel mostra o mês atual (e o "ontem" do mês anterior).
  const limite = somarDias(agora.toISOString().slice(0, 10), -62);
  const enxuto = Object.fromEntries(Object.entries(dias).filter(([d]) => d >= limite));
  try {
    const { error } = await supabase.from('config').upsert({
      chave: CHAVE_DIAS_FECHADOS,
      valor: { dias: enxuto },
      updated_at: agora.toISOString(),
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.warn('[vendasPeriodo] Não guardou os dias fechados:', e?.message);
  }
}

/**
 * Resumo de vendas: hoje, ontem e acumulado do mês (com a lista por dia).
 *
 * Hoje e ontem são contados ao vivo, só com os pedidos pagos desses dias. Dias anteriores vêm do
 * que já foi contado (config `painel_vendas_dias`); os que faltam são contados aos poucos, os mais
 * recentes primeiro (`maxDiasFechados` por chamada). Enquanto um dia não foi contado, mostra o
 * número da metricas_diarias, se houver, e fica marcado como `pendente`.
 */
export async function calcularVendas(supabase, agora = new Date(), { maxDiasFechados = MAX_DIAS_FECHADOS_POR_VEZ } = {}) {
  const hoje = diaSp(agora);
  const mes = hoje.slice(0, 7);
  const ontem = somarDias(hoje, -1);

  const diasMes = [];
  for (let d = `${mes}-01`; d <= hoje; d = somarDias(d, 1)) diasMes.push(d);
  const todosOsDias = ontem.startsWith(mes) ? diasMes : [ontem, ...diasMes];

  const vazio = { faturamento: 0, vendas: 0 };
  const bloco = (v) => ({ faturamento: r2(v.faturamento), vendas: Number(v.vendas) || 0, ticketMedio: v.vendas ? r2(v.faturamento / v.vendas) : 0 });

  // Caminho rápido: soma dentro do Postgres sobre `payments` (23 MB, sem JSONB/TOAST) em ~15 ms.
  // Se a função SQL ainda não estiver instalada na VPS, cai no cálculo antigo sobre `orders`.
  if (typeof supabase?.rpc === 'function') {
    try {
      const inicioConsulta = todosOsDias[0];
      const { data: linhas, error: rpcErr } = await supabase.rpc('vendas_por_dia', {
        p_de: inicioDiaUtc(inicioConsulta),
        p_ate: inicioDiaUtc(somarDias(hoje, 1)),
      }, { timeout: 10000 });
      if (!rpcErr && Array.isArray(linhas)) {
        const porDia = {};
        for (const l of linhas) {
          const dia = String(l?.dia || '').slice(0, 10);
          if (dia) porDia[dia] = { faturamento: r2(l.faturamento), vendas: Number(l.vendas) || 0 };
        }
        const doDiaRpc = (d) => porDia[d] || vazio;
        const dias = diasMes.map((d) => ({ dia: d, ...doDiaRpc(d) }));
        const totalMes = dias.reduce((a, d) => ({ faturamento: a.faturamento + d.faturamento, vendas: a.vendas + d.vendas }), { ...vazio });
        totalMes.faturamento = r2(totalMes.faturamento);
        const diasFechados = dias.length - 1;
        const faturamentoDiasFechados = r2(totalMes.faturamento - doDiaRpc(hoje).faturamento);
        return {
          ok: true,
          fonte: 'payments_rpc',
          atualizadoEm: agora.toISOString(),
          hoje: { dia: hoje, ...bloco(doDiaRpc(hoje)) },
          ontem: { dia: ontem, ...bloco(doDiaRpc(ontem)) },
          mes: {
            mes,
            ...bloco(totalMes),
            mediaPorDia: diasFechados > 0 ? r2(faturamentoDiasFechados / diasFechados) : 0,
            diasPendentes: 0,
            dias: dias.reverse(),
          },
        };
      }
      if (rpcErr) console.warn('[vendasPeriodo] RPC vendas_por_dia indisponível, usando cálculo antigo:', rpcErr.message);
    } catch (e) {
      console.warn('[vendasPeriodo] Falha na RPC vendas_por_dia, usando cálculo antigo:', e?.message);
    }
  }

  const lerTabela = async () => {
    try {
      const { data, error } = await supabase.from('metricas_diarias').select('dia,faturamento,vendas,calculado_em,detalhes').in('dia', todosOsDias);
      if (error) throw new Error(error.message);
      const out = {};
      for (const l of data || []) out[String(l.dia).slice(0, 10)] = { ...l, dia: String(l.dia).slice(0, 10) };
      return out;
    } catch (e) {
      console.warn('[vendasPeriodo] metricas_diarias indisponível:', e?.message);
      return {};
    }
  };
  const [guardadas, fechados] = await Promise.all([lerTabela(), lerDiasFechados(supabase)]);

  // Hoje e ontem em consultas separadas: evita offset=2000/3000 e timeout nos dias de pico.
  const aoVivo = [ontem, hoje];
  const [pedidosOntem, pedidosHoje] = await Promise.all([
    buscarPedidosDoIntervalo(supabase, ontem, ontem),
    buscarPedidosDoIntervalo(supabase, hoje, hoje),
  ]);
  const pedidosMap = new Map();
  for (const p of [...pedidosOntem, ...pedidosHoje]) pedidosMap.set(p.id, p);
  const pedidos = [...pedidosMap.values()];
  const calculadoAoVivo = {};
  for (const m of new Set(aoVivo.map((d) => d.slice(0, 7)))) Object.assign(calculadoAoVivo, somarPorDia(pedidos, m));

  // Dias fechados que ainda não foram contados: um por vez, para não pesar no banco.
  const faltando = diasMes.filter((d) => !aoVivo.includes(d) && !diaFechadoValido(fechados[d], d)).reverse();
  let contouAlgum = false;
  for (const d of faltando.slice(0, Math.max(0, maxDiasFechados))) {
    try {
      const doDia = somarPorDia(await buscarPedidosDoIntervalo(supabase, d, d), d.slice(0, 7))[d];
      fechados[d] = { faturamento: r2(doDia?.faturamento), vendas: Number(doDia?.vendas) || 0, calculadoEm: agora.toISOString() };
      contouAlgum = true;
    } catch (e) {
      console.warn(`[vendasPeriodo] Não contou ${d} agora:`, e?.message);
      break; // banco ocupado: tenta de novo na próxima atualização
    }
  }
  if (contouAlgum) await guardarDiasFechados(supabase, fechados, agora);

  const doDia = (d) => {
    if (aoVivo.includes(d)) return calculadoAoVivo[d] || vazio;
    const f = fechados[d];
    if (diaFechadoValido(f, d)) return { faturamento: r2(f.faturamento), vendas: Number(f.vendas) || 0 };
    const g = guardadas[d];
    return { ...(g ? { faturamento: r2(g.faturamento), vendas: Number(g.vendas) || 0 } : vazio), pendente: true };
  };

  const dias = diasMes.map((d) => {
    const v = doDia(d);
    return { dia: d, faturamento: v.faturamento, vendas: v.vendas, ...(v.pendente ? { pendente: true } : {}) };
  });
  const totalMes = dias.reduce((a, d) => ({ faturamento: a.faturamento + d.faturamento, vendas: a.vendas + d.vendas }), { ...vazio });
  totalMes.faturamento = r2(totalMes.faturamento);
  const diasFechados = dias.length - 1;
  const faturamentoDiasFechados = r2(totalMes.faturamento - doDia(hoje).faturamento);

  return {
    ok: true,
    atualizadoEm: agora.toISOString(),
    hoje: { dia: hoje, ...bloco(doDia(hoje)) },
    ontem: { dia: ontem, ...bloco(doDia(ontem)) },
    mes: {
      mes,
      ...bloco(totalMes),
      mediaPorDia: diasFechados > 0 ? r2(faturamentoDiasFechados / diasFechados) : 0,
      diasPendentes: dias.filter((d) => d.pendente).length,
      dias: dias.reverse(),
    },
  };
}
