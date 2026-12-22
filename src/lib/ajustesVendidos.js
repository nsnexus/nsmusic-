// Ajustes pagos (ritmo/letra pelo chat de suporte) por dia, para o Dashboard (21/12/2026).
//
// Lê a tabela de cobranças: 'efi_ajuste_aplicado' só é gravado depois que a Efí confirma o Pix
// (ajustePago.js:reservarExecucao). Assim entram ajustes de pedidos de qualquer idade, sem baixar
// pedidos. A tabela não guarda a hora do pagamento, então o dia é o da criação do Pix — só difere
// para quem gera o Pix antes da meia-noite e paga depois.
import { diaSp } from './relogioSp.js';
import { inicioDiaUtc, somarDias } from './metricasDiarias.js';

const PAGINA = 1000;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * @param {string} de  AAAA-MM-DD (Brasília)
 * @param {string} ate AAAA-MM-DD, inclusive
 * @returns {Promise<Object<string,{qtd:number,valor:number}>|null>} null = não deu para consultar
 */
export async function buscarAjustesPorDia(supabase, de, ate) {
  try {
    const porDia = {};
    for (let p = 0; p < 20; p += 1) {
      const { data, error } = await supabase.from('order_payment_intents').select('created_at,expected_amount')
        .eq('sku', 'ajuste_musica')
        .eq('provider', 'efi_ajuste_aplicado')
        .gte('created_at', inicioDiaUtc(de))
        .lt('created_at', inicioDiaUtc(somarDias(ate, 1)))
        .order('created_at', { ascending: true }).order('txid', { ascending: true })
        .range(p * PAGINA, p * PAGINA + PAGINA - 1);
      if (error) throw new Error(error.message);
      for (const l of data || []) {
        const dia = diaSp(new Date(l.created_at));
        const alvo = porDia[dia] || (porDia[dia] = { qtd: 0, valor: 0 });
        alvo.qtd += 1;
        alvo.valor = r2(alvo.valor + Number(l.expected_amount));
      }
      if (!data || data.length < PAGINA) break;
    }
    return porDia;
  } catch (e) {
    console.warn('[ajustesVendidos] Não contou os ajustes pagos:', e?.message);
    return null;
  }
}

/**
 * Põe os ajustes no painel de vendas: entram no faturamento, mas não contam como venda nem mudam o
 * ticket médio (é um extra de quem já comprou). `faturamentoPedidos` guarda o valor sem eles.
 */
export function somarAjustesNoPainel(vendas, porDia) {
  if (!porDia) return vendas;
  const vazio = { qtd: 0, valor: 0 };
  const com = (d) => {
    const a = porDia[d.dia] || vazio;
    return { ...d, faturamentoPedidos: d.faturamento, faturamento: r2(d.faturamento + a.valor), ajustes: a };
  };
  const dias = vendas.mes.dias.map(com);
  const total = dias.reduce((s, d) => ({ qtd: s.qtd + d.ajustes.qtd, valor: r2(s.valor + d.ajustes.valor) }), { ...vazio });
  const hoje = com(vendas.hoje);
  const fechados = dias.length - 1;
  const faturamento = r2(vendas.mes.faturamento + total.valor);
  return {
    ...vendas,
    hoje,
    ontem: com(vendas.ontem),
    mes: { ...vendas.mes, dias, faturamento, ajustes: total, mediaPorDia: fechados > 0 ? r2((faturamento - hoje.faturamento) / fechados) : 0 },
  };
}
