// Vendas do dia e acumulado do mês para o Dashboard (pedido do dono, 30/11/2026: "preciso que meu
// dashboard funcione... quero ver os dados do dia e acumulado do mês").
//
// O "Como está o dia" lia a tabela metricas_diarias, recalculada a partir de TODOS os pedidos
// criados no dia (pagos ou não, milhares). Com o movimento alto, o recálculo passava do tempo
// limite da Cloudflare e o painel mostrava a última linha guardada, de horas antes (ex.: 14 vendas
// às 16h). Aqui só entram pedidos PAGOS, buscados pelo índice de paid_at, mais os pedidos recentes
// com add-on (pago em outro dia). Mesmo valor por pedido do resto do painel: calcularFaturamentoPedido.
import { COLUNAS_LEVES_RELATORIO, mapearPedidoRelatorio, remontarExtras } from './pedidosRelatorio';
import { calcularFaturamentoPedido } from './trafficSource';
import { paraRelogioSp, diaSp } from './relogioSp';
import { inicioDiaUtc, somarDias } from './metricasDiarias';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const PAGINA = 1000;
const MAX_PAGINAS = 40; // 40 mil pedidos pagos no mês: muito acima do movimento atual.

async function buscarTudo(montar) {
  const out = [];
  for (let p = 0; p < MAX_PAGINAS; p += 1) {
    const { data, error } = await montar().range(p * PAGINA, p * PAGINA + PAGINA - 1);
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

/** Pedidos que podem ter faturamento no mês: pagos no mês + recentes com add-on. */
export async function buscarPedidosDoMes(supabase, mes) {
  const inicio = inicioDiaUtc(`${mes}-01`);
  const proximoMes = somarDias(`${mes}-28`, 5).slice(0, 7);
  const fim = inicioDiaUtc(`${proximoMes}-01`);
  const desdeAddon = inicioDiaUtc(somarDias(`${mes}-01`, -12));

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

/** Resumo de vendas: hoje, ontem e acumulado do mês (com a lista por dia). */
export async function calcularVendas(supabase, agora = new Date()) {
  const hoje = diaSp(agora);
  const mes = hoje.slice(0, 7);
  const ontem = somarDias(hoje, -1);

  const pedidos = await buscarPedidosDoMes(supabase, mes);
  const porDia = somarPorDia(pedidos, mes);

  // Ontem pode ser do mês anterior (dia 1): busca à parte só nesse caso.
  let porDiaOntem = porDia;
  if (!ontem.startsWith(mes)) porDiaOntem = somarPorDia(await buscarPedidosDoMes(supabase, ontem.slice(0, 7)), ontem.slice(0, 7));

  const vazio = { faturamento: 0, vendas: 0 };
  const bloco = (v) => ({ ...v, ticketMedio: v.vendas ? r2(v.faturamento / v.vendas) : 0 });

  const dias = [];
  for (let d = `${mes}-01`; d <= hoje; d = somarDias(d, 1)) dias.push({ dia: d, ...(porDia[d] || vazio) });
  const totalMes = dias.reduce((a, d) => ({ faturamento: a.faturamento + d.faturamento, vendas: a.vendas + d.vendas }), { ...vazio });
  totalMes.faturamento = r2(totalMes.faturamento);
  const diasFechados = dias.length - 1;
  const faturamentoDiasFechados = r2(totalMes.faturamento - (porDia[hoje]?.faturamento || 0));

  return {
    ok: true,
    atualizadoEm: agora.toISOString(),
    hoje: { dia: hoje, ...bloco(porDia[hoje] || vazio) },
    ontem: { dia: ontem, ...bloco(porDiaOntem[ontem] || vazio) },
    mes: {
      mes,
      ...bloco(totalMes),
      mediaPorDia: diasFechados > 0 ? r2(faturamentoDiasFechados / diasFechados) : 0,
      dias: dias.reverse(),
    },
  };
}
