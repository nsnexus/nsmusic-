import { custoKiePorGeracao } from './dolarCartao.js';

// Números do topo do painel, do funil e das abas, somados dentro do banco (função painel_resumo,
// supabase/migrations/20261221_painel_admin.sql).
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;

/** Devolve null se a função ainda não existe no banco ou falhou: quem chama usa a conta antiga. */
export async function buscarPainelResumo(supabase, { de = null, ate = null, custoKie } = {}) {
  if (typeof supabase?.rpc !== 'function') return null;
  const { data, error } = await supabase.rpc('painel_resumo', { p_de: de, p_ate: ate }, { timeout: 20000 });
  if (error || !data?.faturamento) {
    // Banco lento não pode cair na conta antiga, que é ainda mais pesada.
    if (error && !/PGRST202|HTTP 404/.test(error.message)) throw new Error(error.message);
    return null;
  }
  return traduzirResumo(data, custoKie);
}

export function traduzirResumo({ faturamento: f, geracoes: g, funil, mercados }, custoKie = custoKiePorGeracao()) {
  const cartaoLiquido = r2(f.cartao_liquido);
  const mercado = (us) => {
    const m = (mercados || []).find((x) => x.us === us) || {};
    return { todos: n(m.todos), ALL: n(m.visiveis), NEW: n(m.novos), PRODUCTION: n(m.producao), FINISHED: n(m.finalizados) };
  };
  const BR = mercado(false);
  const US = mercado(true);
  const f2 = Object.fromEntries(Object.entries(funil || {}).map(([k, v]) => [k, n(v)]));
  const bot = n(g?.bot);
  const kie = n(g?.kie);
  return {
    faturamentoTotal: r2(f.total),
    faturamentoLiquido: r2(n(f.pix) + cartaoLiquido),
    pixTotal: r2(f.pix),
    pixCount: n(f.pix_n),
    cardTotal: r2(f.cartao),
    cardFees: r2(n(f.cartao) - cartaoLiquido),
    cardNet: cartaoLiquido,
    cardBlocked: r2(cartaoLiquido - n(f.cartao_liberado)),
    cardReleased: r2(f.cartao_liberado),
    cardCount: n(f.cartao_n),
    vendasCount: n(f.vendas),
    geracoes: bot + kie,
    geracoesTotal: bot + kie,
    geracoesBot: bot,
    geracoesKie: kie,
    gastoGeracao: r2(kie * custoKie),
    gastoKie: r2(kie * custoKie),
    economiaBot: r2(bot * custoKie),
    funil: f2,
    contagens: { BR, US, ALL: Object.fromEntries(Object.keys(BR).map((k) => [k, BR[k] + US[k]])) },
    source: 'painel_resumo',
  };
}
