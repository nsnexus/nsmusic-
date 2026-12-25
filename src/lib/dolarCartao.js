// Quanto custa em reais, no cartão, o que é cobrado em dólar (Kie e contas de anúncio em dólar).
//
// Conferido na fatura do Nubank de dezembro/2026: o cartão usa o dólar do Banco Central (PTAX venda)
// do ÚLTIMO dia útil antes da compra + 4%, e cobra 3,5% de IOF por fora. Ex.: 23/12 fechou a 5,6568;
// US$ 100 em 24/12 saíram por R$ 588,31 + R$ 20,59 de IOF.
//
// Sem dependências do servidor: as constantes também são usadas no navegador.

export const SPREAD_CARTAO = 0.04;
export const IOF_COMPRA_INTERNACIONAL = 0.035;
// Só para quando o Banco Central não responder (última PTAX conhecida, 24/12/2026).
export const PTAX_RESERVA = 5.6779;

// Kie: 12 créditos por geração; o dono compra o pacote de US$ 1.250 = 275.000 créditos (10% de bônus).
export const KIE_CREDITOS_POR_GERACAO = 12;
const USD_POR_CREDITO = 1250 / 275000;
export const KIE_USD_POR_GERACAO = KIE_CREDITOS_POR_GERACAO * USD_POR_CREDITO;

/**
 * metricas_diarias guarda o gasto da Kie a R$ 0,30 por geração, e continua assim: os pedidos antigos
 * são apagados e o dia fechado não pode ser recontado. Quem lê converte para o custo do dia.
 */
export const KIE_VALOR_GUARDADO = 0.30;

export const dolarNoCartao = (ptax) => ptax * (1 + SPREAD_CARTAO) * (1 + IOF_COMPRA_INTERNACIONAL);
export const custoKiePorGeracao = (ptax = PTAX_RESERVA) => KIE_USD_POR_GERACAO * dolarNoCartao(ptax);

const DIA_MS = 24 * 3600 * 1000;
const CACHE_MS = 60 * 60 * 1000;
const CACHE_FALHA_MS = 5 * 60 * 1000;
const cache = new Map();
const menosDias = (dia, n) => new Date(Date.parse(`${dia}T12:00:00Z`) - n * DIA_MS).toISOString().slice(0, 10);
const paraBcb = (dia) => dia.split('-').reverse().join('/');

/**
 * PTAX que vale para cada dia do período. Nunca lança: sem o Banco Central, usa a reserva.
 * @returns {Promise<(dia: string) => number>}
 */
export async function ptaxPorDia(desde, ate, { fetchImpl = fetch, agora = Date.now() } = {}) {
  const chave = `${desde}_${ate}`;
  let cotacoes = cache.get(chave);
  if (!cotacoes || agora - cotacoes.em > (cotacoes.falhou ? CACHE_FALHA_MS : CACHE_MS)) {
    try {
      // 12 dias antes: cobre feriado prolongado.
      const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados?formato=json&dataInicial=${paraBcb(menosDias(desde, 12))}&dataFinal=${paraBcb(ate)}`;
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const lista = (await res.json())
        .map((l) => ({ dia: String(l.data).split('/').reverse().join('-'), valor: Number(l.valor) }))
        .filter((l) => l.valor > 1 && l.valor < 50)
        .sort((a, b) => a.dia.localeCompare(b.dia));
      if (!lista.length) throw new Error('sem cotação');
      cotacoes = { em: agora, lista };
      if (cache.size > 50) cache.clear();
      cache.set(chave, cotacoes);
    } catch (e) {
      console.warn('[dolarCartao] Banco Central não respondeu:', e?.message);
      // Guarda a falha (com a última lista boa) para não esperar o prazo de novo a cada linha do relatório.
      cotacoes = { em: agora, lista: cotacoes?.lista || [], falhou: true };
      cache.set(chave, cotacoes);
    }
  }
  const lista = cotacoes?.lista || [];
  return (dia) => lista.filter((l) => l.dia < dia).at(-1)?.valor || lista[0]?.valor || PTAX_RESERVA;
}
