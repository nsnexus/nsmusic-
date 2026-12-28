import { inicioDiaUtc, somarDias } from './metricasDiarias.js';

const n = (v) => Number(v) || 0;
export const CAMPOS_FUNIL = ['geracoes', 'musicas', 'principais', 'bonus', 'ouviram', 'pix', 'copiaram', 'pagas'];

/** Pagas ÷ principais, em % com 1 casa. Bônus é grátis e não entra. */
export function taxaConversao(f) {
  return n(f?.principais) > 0 ? Math.round((n(f.pagas) / n(f.principais)) * 1000) / 10 : 0;
}

/** Números de um dia de Brasília (AAAA-MM-DD). Lança `funil_nao_instalado` se falta a função no banco. */
export async function lerFunilDoDia(supabase, dia) {
  const { data, error } = await supabase.rpc('funil_dia', { p_de: inicioDiaUtc(dia), p_ate: inicioDiaUtc(somarDias(dia, 1)) }, { timeout: 25000 });
  if (error) throw new Error(/PGRST202|HTTP 404/.test(error.message || '') ? 'funil_nao_instalado' : error.message);
  const f = Object.fromEntries(CAMPOS_FUNIL.map((c) => [c, n(data?.[c])]));
  return { dia, ...f, conversao: taxaConversao(f) };
}

export function somarFunis(lista) {
  const f = Object.fromEntries(CAMPOS_FUNIL.map((c) => [c, lista.reduce((a, d) => a + n(d[c]), 0)]));
  return { ...f, conversao: taxaConversao(f) };
}

/** Etapas em ordem, com quantos passaram e quantos pararam ali. */
export function etapasDoFunil(f) {
  const etapas = [
    ['Música pronta', f.principais], ['Ouviram a prévia', f.ouviram], ['Geraram o Pix', f.pix], ['Copiaram o Pix', f.copiaram], ['Pagaram', f.pagas],
  ].map(([nome, qtd]) => ({ nome, qtd: n(qtd) }));
  return etapas.map((e, i) => {
    const antes = i ? etapas[i - 1].qtd : e.qtd;
    return { ...e, perdeu: Math.max(0, antes - e.qtd), percPerda: antes > 0 ? Math.round((Math.max(0, antes - e.qtd) / antes) * 100) : 0 };
  });
}
