// Vendas do dia e acumulado do mês para o Dashboard (pedido do dono, 30/11/2026: "preciso que meu
// dashboard funcione... quero ver os dados do dia e acumulado do mês").
//
// O "Como está o dia" lia a tabela metricas_diarias, recalculada a partir de TODOS os pedidos
// criados no dia (pagos ou não, milhares). Com o movimento alto, o recálculo passava do tempo
// limite da Cloudflare e o painel mostrava a última linha guardada, de horas antes (ex.: 14 vendas
// às 16h). Aqui os dias recentes são contados só com pedidos PAGOS (índice de paid_at) e os dias
// fechados vêm da tabela. Mesmo valor por pedido do resto do painel: calcularFaturamentoPedido.
import { COLUNAS_LEVES_RELATORIO, mapearPedidoRelatorio, remontarExtras } from './pedidosRelatorio';
import { calcularFaturamentoPedido } from './trafficSource';
import { paraRelogioSp, diaSp } from './relogioSp';
import { inicioDiaUtc, somarDias, linhaValida } from './metricasDiarias';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const PAGINA = 1000;
const MAX_PAGINAS = 40; // 40 mil pedidos pagos no mês: muito acima do movimento atual.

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
export async function buscarPedidosDoIntervalo(supabase, de, ate) {
  const inicio = inicioDiaUtc(de);
  const fim = inicioDiaUtc(somarDias(ate, 1));
  const desdeAddon = inicioDiaUtc(somarDias(de, -12));

  const [pagos, comAddon] = await Promise.all([
    buscarTudo(() => supabase.from('orders').select(COLUNAS_LEVES_RELATORIO)
      .is('deleted_at', null)
      .in('payment_status', ['PAGO', 'PAGAMENTO_APROVADO'])
      .gte('paid_at', inicio).lt('paid_at', fim)
      .order('paid_at', { ascending: true }).order('id', { ascending: true })),
    buscarTudo(() => supabase.from('orders').select(COLUNAS_LEVES_RELATORIO)
      .is('deleted_at', null)
      .gte('created_at', desdeAddon).lt('created_at', fim)
      .or('has_video_access.is.true,has_carta_access.is.true,has_playback_access.is.true,has_retrospectiva_access.is.true,has_karaoke_access.is.true')
      .order('created_at', { ascending: true }).order('id', { ascending: true })),
  ]);
  const porId = new Map();
  for (const row of [...pagos, ...comAddon]) porId.set(row.id, row);
  return [...porId.values()].map((row) => paraRelogioSp(mapearPedidoRelatorio(remontarExtras(row))));
}

// Dias recalculados ao vivo no máximo por chamada (hoje, ontem e algum dia sem linha fechada).
const MAX_DIAS_AO_VIVO = 4;

/**
 * Resumo de vendas: hoje, ontem e acumulado do mês (com a lista por dia).
 *
 * Dias FECHADOS vêm da tabela metricas_diarias (calculados com a mesma conta e nunca mais mudam).
 * Hoje, ontem e dias sem linha fechada são contados ao vivo, só com pedidos pagos desses dias:
 * poucas centenas de linhas em vez do mês inteiro, para responder rápido mesmo com o banco ocupado.
 */
export async function calcularVendas(supabase, agora = new Date()) {
  const hoje = diaSp(agora);
  const mes = hoje.slice(0, 7);
  const ontem = somarDias(hoje, -1);

  const diasMes = [];
  for (let d = `${mes}-01`; d <= hoje; d = somarDias(d, 1)) diasMes.push(d);
  const todosOsDias = ontem.startsWith(mes) ? diasMes : [ontem, ...diasMes];

  let guardadas = {};
  try {
    const { data, error } = await supabase.from('metricas_diarias').select('dia,faturamento,vendas,calculado_em,detalhes').in('dia', todosOsDias);
    if (error) throw new Error(error.message);
    for (const l of data || []) guardadas[String(l.dia).slice(0, 10)] = { ...l, dia: String(l.dia).slice(0, 10) };
  } catch (e) {
    console.warn('[vendasPeriodo] metricas_diarias indisponível:', e?.message);
    guardadas = {};
  }

  // Hoje e ontem sempre ao vivo; outros dias só se não houver linha válida (limitado).
  const aoVivo = [hoje, ontem];
  for (const d of [...todosOsDias].reverse()) {
    if (aoVivo.length >= MAX_DIAS_AO_VIVO) break;
    if (!aoVivo.includes(d) && !linhaValida(guardadas[d], hoje, agora)) aoVivo.push(d);
  }
  aoVivo.sort();
  const pedidos = await buscarPedidosDoIntervalo(supabase, aoVivo[0], hoje);
  const calculadoAoVivo = {};
  for (const m of new Set(aoVivo.map((d) => d.slice(0, 7)))) Object.assign(calculadoAoVivo, somarPorDia(pedidos, m));

  const vazio = { faturamento: 0, vendas: 0 };
  const doDia = (d) => {
    if (aoVivo.includes(d)) return calculadoAoVivo[d] || vazio;
    const g = guardadas[d];
    return g ? { faturamento: r2(g.faturamento), vendas: Number(g.vendas) || 0 } : vazio;
  };
  const bloco = (v) => ({ ...v, ticketMedio: v.vendas ? r2(v.faturamento / v.vendas) : 0 });

  const dias = diasMes.map((d) => ({ dia: d, ...doDia(d) }));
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
      dias: dias.reverse(),
    },
  };
}
