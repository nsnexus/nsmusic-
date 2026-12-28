// Painel "Hoje / Mês até agora" do Dashboard abrindo NA HORA.
//
// Antes, cada abertura (e cada atualização de 2 em 2 min) contava as vendas e buscava os anúncios
// na Meta ali na frente do dono: com o banco lento, ficava em "Carregando vendas…" ou dava erro e
// "não atualizava direito" (03/12/2026). Agora:
//  - o último resultado fica guardado (config `painel_vendas`) e volta em milissegundos;
//  - se tiver mais de 1 minuto, a conta nova roda em segundo plano e a tela pega na próxima busca;
//  - o total de hoje e de ontem também vai para a tabela metricas_diarias (faturamento/vendas),
//    a mesma que guarda os dias fechados — o widget e os relatórios leem os mesmos números.
import { calcularVendas } from './vendasPeriodo';
import { gastoAnunciosComManual } from './resumoDia';
import { diaSp } from './relogioSp';
import { ptaxPorDia, custoKiePorGeracao, KIE_VALOR_GUARDADO } from './dolarCartao';
import { custosDeHoje, estimarDiasSemConta } from './custosDoDia';
import { buscarAjustesPorDia, somarAjustesNoPainel } from './ajustesVendidos';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const CHAVE = 'painel_vendas';
// Subir quando a conta mudar: painel guardado com a conta antiga é refeito em vez de mostrado.
export const VERSAO_PAINEL = 2;
export const IDADE_PARA_ATUALIZAR_MS = 2 * 60 * 1000;
const ANUNCIOS_TIMEOUT_MS = 15000;

async function anunciosPorDia(env, supabase, since, until) {
  const ads = await Promise.race([
    gastoAnunciosComManual(env, supabase, since, until),
    new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ANUNCIOS_TIMEOUT_MS)),
  ]);
  return (d) => r2((Number(ads?.meta?.byDate?.[d]) || 0)
    + (Number(ads?.meta?.byDateTaxable?.[d]) || 0) * 0.138
    + (Number(ads?.tiktok?.byDate?.[d]) || 0)
    + (Number(ads?.google?.byDate?.[d]) || 0));
}

/**
 * Kie e WhatsApp de cada dia, já guardados em metricas_diarias pelo Dashboard. Não recalcula: contar
 * hoje aqui estoura o tempo com o movimento alto. Dia com venda e Kie zerada ainda não foi contado.
 */
async function custosPorDia(supabase, vendas, agora) {
  const porDia = new Map();
  const hoje = vendas.hoje.dia;
  const vendasDe = new Map([vendas.ontem, ...vendas.mes.dias, vendas.hoje].filter((d) => d?.dia).map((d) => [d.dia, d.vendas]));
  try {
    const { data, error } = await supabase.from('metricas_diarias').select('dia,gasto_kie,gasto_whatsapp,calculado_em').in('dia', [...vendasDe.keys()]);
    if (error) throw new Error(error.message);
    const linhas = (data || []).map((l) => ({ ...l, dia: String(l.dia).slice(0, 10), vendas: vendasDe.get(String(l.dia).slice(0, 10)) }));
    const contados = linhas.filter((l) => l.dia !== hoje && Number(l.gasto_kie) > 0);
    const deHoje = custosDeHoje(linhas.find((l) => l.dia === hoje), contados, vendas.hoje.vendas, agora);
    if (deHoje) contados.push({ dia: hoje, vendas: vendas.hoje.vendas, ...deHoje });
    contados.push(...estimarDiasSemConta(vendas.mes.dias, contados));
    if (!contados.length) return porDia;
    const datas = contados.map((l) => String(l.dia).slice(0, 10)).sort();
    const ptax = await ptaxPorDia(datas[0], datas.at(-1));
    for (const l of contados) {
      const dia = String(l.dia).slice(0, 10);
      porDia.set(dia, { kie: r2((l.gasto_kie / KIE_VALOR_GUARDADO) * custoKiePorGeracao(ptax(dia))), whatsapp: r2(l.gasto_whatsapp), ...(l.estimado ? { estimado: true } : {}) });
    }
  } catch (e) {
    console.warn('[painelVendas] Custos de Kie/WhatsApp indisponíveis:', e?.message);
  }
  return porDia;
}

/** Lucro = vendas − anúncios − Kie − WhatsApp (24/12/2026: antes a tabela só tirava os anúncios). */
function comLucro(vendas, anuncios, custos) {
  if (!anuncios) return { anuncios, custos: null };
  vendas.mes.dias = vendas.mes.dias.map((d) => {
    const c = custos.get(d.dia);
    return { ...d, kie: c?.kie ?? null, whatsapp: c?.whatsapp ?? null, ...(c?.estimado ? { custoEstimado: true } : {}), lucro: r2(d.faturamento - (d.anuncios || 0) - (c?.kie || 0) - (c?.whatsapp || 0)) };
  });
  const somar = (campo) => r2(vendas.mes.dias.reduce((a, d) => a + (Number(d[campo]) || 0), 0));
  const hoje = custos.get(vendas.hoje.dia) || null;
  const mes = { kie: somar('kie'), whatsapp: somar('whatsapp'), diasSemConta: vendas.mes.dias.filter((d) => d.kie === null && d.vendas > 0).length, diasEstimados: vendas.mes.dias.filter((d) => d.custoEstimado).length };
  return {
    anuncios: {
      ...anuncios,
      lucroHoje: r2(anuncios.lucroHoje - (hoje?.kie || 0) - (hoje?.whatsapp || 0)),
      lucroMes: r2(anuncios.lucroMes - mes.kie - mes.whatsapp),
    },
    custos: { hoje, mes },
  };
}

/** Conta tudo de novo (vendas + anúncios + lucro). Lança se as vendas falharem. */
export async function montarPainel(env, supabase, agora = new Date(), opcoes = {}) {
  const { anterior = null, ...opcoesVendas } = opcoes;
  const semAjustes = await calcularVendas(supabase, agora, opcoesVendas);
  const inicio = [`${semAjustes.mes.mes}-01`, semAjustes.ontem.dia].sort()[0];
  const vendas = somarAjustesNoPainel(semAjustes, await buscarAjustesPorDia(supabase, inicio, semAjustes.hoje.dia));
  let anuncios = null;
  try {
    const porDia = await anunciosPorDia(env, supabase, `${vendas.mes.mes}-01`, vendas.hoje.dia);
    const hoje = porDia(vendas.hoje.dia);
    const mes = r2(vendas.mes.dias.reduce((a, d) => a + porDia(d.dia), 0));
    anuncios = {
      hoje,
      mes,
      lucroHoje: r2(vendas.hoje.faturamento - hoje),
      lucroMes: r2(vendas.mes.faturamento - mes),
      atualizadoEm: agora.toISOString(),
      desatualizado: false,
    };
    vendas.mes.dias = vendas.mes.dias.map((d) => ({ ...d, anuncios: porDia(d.dia) }));
  } catch (e) {
    console.warn('[painelVendas] Anúncios indisponíveis:', e?.message);
    if (anterior?.anuncios && anterior?.mes?.mes === vendas.mes.mes && Array.isArray(anterior.mes.dias)) {
      const guardadoPorDia = new Map(
        anterior.mes.dias
          .filter((d) => d?.dia && Number.isFinite(Number(d.anuncios)))
          .map((d) => [d.dia, Number(d.anuncios)])
      );
      if (guardadoPorDia.size > 0) {
        const porDiaGuardado = (d) => r2(guardadoPorDia.get(d) || 0);
        const hoje = porDiaGuardado(vendas.hoje.dia);
        const mes = r2(vendas.mes.dias.reduce((a, d) => a + porDiaGuardado(d.dia), 0));
        anuncios = {
          hoje,
          mes,
          lucroHoje: r2(vendas.hoje.faturamento - hoje),
          lucroMes: r2(vendas.mes.faturamento - mes),
          atualizadoEm: anterior.anuncios.atualizadoEm || anterior.atualizadoEm,
          desatualizado: true,
        };
        vendas.mes.dias = vendas.mes.dias.map((d) => ({ ...d, anuncios: porDiaGuardado(d.dia) }));
      }
    }
  }
  return { ...vendas, v: VERSAO_PAINEL, ...comLucro(vendas, anuncios, await custosPorDia(supabase, vendas, agora)) };
}

/** Guarda o painel e grava hoje/ontem na metricas_diarias. Falha de gravação não derruba nada. */
export async function salvarPainel(supabase, painel) {
  try {
    const { error } = await supabase.from('config').upsert({ chave: CHAVE, valor: painel, updated_at: painel.atualizadoEm });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.warn('[painelVendas] Não guardou o painel:', e?.message);
  }
  try {
    const linhas = [painel.hoje, painel.ontem].filter((d) => d?.dia).map((d) => ({ dia: d.dia, faturamento: d.faturamentoPedidos ?? d.faturamento, vendas: d.vendas }));
    const { error } = await supabase.from('metricas_diarias').upsert(linhas, { onConflict: 'dia' });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.warn('[painelVendas] Não gravou hoje/ontem na metricas_diarias:', e?.message);
  }
}

export async function lerPainelGuardado(supabase) {
  try {
    const { data, error } = await supabase.from('config').select('valor').eq('chave', CHAVE).limit(1);
    if (error) return null;
    const valor = data?.[0]?.valor;
    return valor?.ok && valor?.atualizadoEm && valor.v === VERSAO_PAINEL ? valor : null;
  } catch {
    return null;
  }
}

export async function atualizarPainel(env, supabase, agora = new Date(), opcoes = {}) {
  const painel = await montarPainel(env, supabase, agora, opcoes);
  await salvarPainel(supabase, painel);
  return painel;
}

/**
 * O que a rota devolve: o guardado na hora (atualizando em segundo plano se tiver mais de 1 min) ou,
 * sem nada guardado recente, a conta feita agora.
 * @param {(p: Promise) => void} [emSegundoPlano] ctx.waitUntil da Cloudflare
 */
export async function obterPainel(env, supabase, { agora = new Date(), emSegundoPlano, forcar = false, somenteGuardado = false } = {}) {
  const guardado = await lerPainelGuardado(supabase);
  const idade = guardado ? agora.getTime() - Date.parse(guardado.atualizadoEm) : Infinity;
  const mesmoDia = guardado?.hoje?.dia === diaSp(agora);

  // Modo manual: mostra o último painel salvo de hoje sem disparar recálculo automático.
  if (!forcar && somenteGuardado && guardado && mesmoDia) {
    return { ...guardado, atualizando: false };
  }

  // Guardado de hoje, de qualquer hora: volta já (a tela mostra o horário) e atualiza por trás.
  if (!forcar && guardado && mesmoDia && (idade < IDADE_PARA_ATUALIZAR_MS || emSegundoPlano)) {
    if (idade >= IDADE_PARA_ATUALIZAR_MS && emSegundoPlano) {
      emSegundoPlano(atualizarPainel(env, supabase, agora, { anterior: guardado }).catch((e) => console.warn('[painelVendas] Atualização em segundo plano falhou:', e?.message)));
      return { ...guardado, atualizando: true };
    }
    return { ...guardado, atualizando: false };
  }
  try {
    // Botão Atualizar: aproveita para contar mais dias fechados de uma vez.
    const opcoes = forcar ? { maxDiasFechados: 5, anterior: guardado } : { anterior: guardado };
    return { ...(await atualizarPainel(env, supabase, agora, opcoes)), atualizando: false };
  } catch (e) {
    // Banco lento: melhor mostrar o último guardado (com o horário) do que só um erro.
    if (guardado && mesmoDia) return { ...guardado, atualizando: false, desatualizado: true };
    throw e;
  }
}
