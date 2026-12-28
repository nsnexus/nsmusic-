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

/**
 * Dias fechados que ficaram sem a conta de Kie/WhatsApp: estima pelo custo médio por venda dos dias
 * já contados. Sem isto, o lucro do mês saía maior do que é (27/12/2026: 7 dias sem conta).
 * @param {Array<{dia:string,vendas:number}>} dias  dias com venda
 * @param {Array} contados  linhas com gasto_kie > 0
 */
export function estimarDiasSemConta(dias, contados) {
  const base = (contados || []).filter((l) => n(l.gasto_kie) > 0 && n(l.vendas) > 0);
  const vendas = base.reduce((a, l) => a + n(l.vendas), 0);
  if (!vendas) return [];
  const media = (campo) => base.reduce((a, l) => a + n(l[campo]), 0) / vendas;
  const kie = media('gasto_kie');
  const whatsapp = media('gasto_whatsapp');
  const jaTem = new Set(contados.map((l) => l.dia));
  return dias.filter((d) => n(d.vendas) > 0 && !jaTem.has(d.dia))
    .map((d) => ({ dia: d.dia, vendas: d.vendas, gasto_kie: kie * d.vendas, gasto_whatsapp: whatsapp * d.vendas, estimado: true }));
}
