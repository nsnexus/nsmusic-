// Um lucro só no Dashboard (27/12/2026).
//
// O quadro "Hoje / Mês até agora" soma todos os pagamentos confirmados. O card por plataforma soma os
// dias já processados pedido a pedido, e dias faltando deixavam o mês R$ 130 mil menor. Agora os
// totais vêm sempre do quadro, e as plataformas entram só com a PROPORÇÃO de cada uma.

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** Totais do período no quadro principal, ou null se ele não cobre esse período. */
export function totaisDoPainel(painel, { mes, dia = null }) {
  if (!painel?.anuncios || painel.mes?.mes !== mes) return null;
  if (!dia) {
    if (!painel.custos?.mes) return null;
    return { faturamento: painel.mes.faturamento, vendas: painel.mes.vendas, anuncios: painel.anuncios.mes, kie: painel.custos.mes.kie, whatsapp: painel.custos.mes.whatsapp, lucro: painel.anuncios.lucroMes };
  }
  const d = (painel.mes.dias || []).find((x) => x.dia === dia);
  if (!d || d.kie == null) return null;
  return { faturamento: d.faturamento, vendas: d.vendas, anuncios: d.anuncios || 0, kie: d.kie, whatsapp: d.whatsapp || 0, lucro: d.lucro };
}

/** Lista de plataformas na escala dos totais do quadro, mantendo a proporção entre elas. */
export function plataformasNaEscala(lista, ref) {
  if (!ref) return lista;
  const soma = (c) => lista.reduce((a, p) => a + (Number(p[c]) || 0), 0);
  const fator = (total, campo) => (soma(campo) > 0 ? total / soma(campo) : 1);
  const f = { faturamento: fator(ref.faturamento, 'faturamento'), vendas: fator(ref.vendas, 'pedidosPagos'), kie: fator(ref.kie, 'gastoKie'), whatsapp: fator(ref.whatsapp, 'gastoWhatsApp') };
  const inteiro = (v, k) => Math.round((Number(v) || 0) * k);
  return lista.map((p) => ({
    ...p,
    faturamento: r2(p.faturamento * f.faturamento),
    pedidosPagos: inteiro(p.pedidosPagos, f.vendas),
    pedidosCriados: inteiro(p.pedidosCriados, f.vendas),
    musicasGeradas: inteiro(p.musicasGeradas, f.vendas),
    geracoesKie: inteiro(p.geracoesKie, f.kie),
    gastoKie: r2(p.gastoKie * f.kie),
    mensagensWhatsApp: inteiro(p.mensagensWhatsApp, f.whatsapp),
    gastoWhatsApp: r2(p.gastoWhatsApp * f.whatsapp),
  }));
}
