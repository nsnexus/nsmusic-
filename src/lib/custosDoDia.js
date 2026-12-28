// Kie e WhatsApp de HOJE para o cálculo do lucro.
//
// A conta exata percorre todos os pedidos do dia e só acontece quando o Dashboard consegue fazê-la.
// Até lá, o painel "Hoje" mostrava o lucro sem descontar nada e o card por plataforma mostrava outro
// valor (27/12/2026: R$ 9.711,97 contra R$ 7.369,33). Agora, sem conta recente, estima pelo custo
// médio por venda dos últimos dias já contados. Valores em unidades de metricas_diarias.

const n = (v) => Number(v) || 0;
const RECENTE_MS = 30 * 60 * 1000;
const DIAS_NA_MEDIA = 3;

/**
 * @param {Object|null} linhaHoje  { gasto_kie, gasto_whatsapp, calculado_em }
 * @param {Array} anteriores       linhas de dias anteriores { dia, vendas, gasto_kie, gasto_whatsapp }
 * @param {number} vendasHoje
 * @returns {{gasto_kie:number, gasto_whatsapp:number, estimado:boolean}|null} null = não dá para saber
 */
export function custosDeHoje(linhaHoje, anteriores, vendasHoje, agora = new Date()) {
  const kie = n(linhaHoje?.gasto_kie);
  const whatsapp = n(linhaHoje?.gasto_whatsapp);
  const idade = agora.getTime() - Date.parse(linhaHoje?.calculado_em || '');
  if (kie > 0 && idade < RECENTE_MS) return { gasto_kie: kie, gasto_whatsapp: whatsapp, estimado: false };

  const base = (anteriores || []).filter((l) => n(l?.gasto_kie) > 0 && n(l?.vendas) > 0)
    .sort((a, b) => String(b.dia).localeCompare(String(a.dia))).slice(0, DIAS_NA_MEDIA);
  const vendas = base.reduce((a, l) => a + n(l.vendas), 0);
  if (!vendas) return kie > 0 ? { gasto_kie: kie, gasto_whatsapp: whatsapp, estimado: false } : null;
  const porVenda = (campo) => (base.reduce((a, l) => a + n(l[campo]), 0) / vendas) * n(vendasHoje);
  // O gasto só cresce durante o dia: nunca mostra menos do que já foi contado.
  return {
    gasto_kie: Math.max(kie, porVenda('gasto_kie')),
    gasto_whatsapp: Math.max(whatsapp, porVenda('gasto_whatsapp')),
    estimado: true,
  };
}
