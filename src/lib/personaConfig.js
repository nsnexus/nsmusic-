// Quem é a atendente do WhatsApp e o que ela já aprendeu com o dono (painel → Atendimentos).
//
// "Aprender com o tempo" aqui é concreto: o dono corrige uma resposta ou responde uma dúvida, isso
// vira uma LIÇÃO, e todas as lições vão junto em cada conversa seguinte. Nada é aprendido sozinho com
// texto de cliente — senão qualquer um ensinaria a atendente a prometer o que não existe.

import { getSupabaseEdge } from './supabase-edge.js';
import { normalizarAusencia, marcarManual } from './ausencia.js';

export const CHAVE_PERSONA = 'atendente_persona';
const PREFIXO_DUVIDA = 'atendente_duvida_';
const PREFIXO_CONVERSA = 'autoresponder_conversa_';
const MAX_LICOES = 80;

export const PERSONA_PADRAO = {
  ligada: true,
  nome: 'Lia',
  jeito: 'Simpática, paciente e direta. Fala como quem trabalha no estúdio há anos e gosta do que faz. Se importa com a homenagem do cliente e pede desculpa quando a gente errou.',
  licoes: [],
};

const texto = (v, n) => String(v ?? '').trim().slice(0, n);

export function normalizarPersona(v) {
  const p = v && typeof v === 'object' ? v : {};
  return {
    ligada: p.ligada !== false,
    nome: texto(p.nome, 30) || PERSONA_PADRAO.nome,
    jeito: texto(p.jeito, 1500) || PERSONA_PADRAO.jeito,
    ausencia: normalizarAusencia(p.ausencia),
    licoes: (Array.isArray(p.licoes) ? p.licoes : [])
      .map((l) => ({ id: texto(l?.id, 40), situacao: texto(l?.situacao, 400), resposta: texto(l?.resposta, 600), em: texto(l?.em, 30) }))
      .filter((l) => l.id && l.situacao && l.resposta)
      .slice(-MAX_LICOES),
  };
}

export async function lerPersona(env = {}) {
  const supabase = getSupabaseEdge(env);
  if (!supabase) return normalizarPersona(null);
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', CHAVE_PERSONA).maybeSingle();
    return normalizarPersona(data?.valor);
  } catch (err) {
    console.warn('[persona] Falha ao ler a configuração:', err?.message);
    return normalizarPersona(null);
  }
}

/** Lê para EDITAR: erro de banco precisa aparecer, senão salvar por cima apagaria as lições. */
async function lerParaEditar(supabase) {
  const { data, error } = await supabase.from('config').select('valor').eq('chave', CHAVE_PERSONA).maybeSingle();
  if (error) throw new Error('Não foi possível ler a configuração atual.');
  return normalizarPersona(data?.valor);
}

async function gravar(supabase, persona) {
  const { error } = await supabase.from('config').upsert({ chave: CHAVE_PERSONA, valor: persona, updated_at: new Date().toISOString() });
  if (error) throw new Error('Não foi possível salvar.');
  return persona;
}

function banco(env) {
  const supabase = getSupabaseEdge(env);
  if (!supabase) throw new Error('Banco indisponível.');
  return supabase;
}

export async function salvarPersona({ ligada, nome, jeito }, env = {}) {
  const supabase = banco(env);
  const atual = await lerParaEditar(supabase);
  return gravar(supabase, normalizarPersona({ ...atual, ligada, nome, jeito }));
}

export async function lerAusencia(env = {}) {
  return (await lerParaEditar(banco(env))).ausencia;
}

/** Horário fixo do dono. Não mexe no botão manual: quem marcou que saiu continua fora. */
export async function salvarAusencia({ ligado, inicio, fim }, env = {}) {
  const supabase = banco(env);
  const atual = await lerParaEditar(supabase);
  return (await gravar(supabase, normalizarPersona({ ...atual, ausencia: { ...atual.ausencia, ligado, inicio, fim } }))).ausencia;
}

/** Botão "Vou sair agora" / "Voltei". */
export async function marcarPresenca(fora, env = {}) {
  const supabase = banco(env);
  const atual = await lerParaEditar(supabase);
  return (await gravar(supabase, normalizarPersona({ ...atual, ausencia: marcarManual(atual.ausencia, fora) }))).ausencia;
}

export async function ensinar({ situacao, resposta, duvidaId = '' }, env = {}) {
  const supabase = banco(env);
  const atual = await lerParaEditar(supabase);
  if (atual.licoes.length >= MAX_LICOES) throw new Error(`Já são ${MAX_LICOES} lições. Apague alguma antiga antes de ensinar outra.`);
  const em = new Date().toISOString();
  const persona = await gravar(supabase, normalizarPersona({
    ...atual,
    licoes: [...atual.licoes, { id: `l${Date.now().toString(36)}`, situacao, resposta, em }],
  }));
  if (duvidaId) await apagarDuvida(duvidaId, env);
  return persona;
}

export async function apagarLicao(id, env = {}) {
  const supabase = banco(env);
  const atual = await lerParaEditar(supabase);
  return gravar(supabase, { ...atual, licoes: atual.licoes.filter((l) => l.id !== id) });
}

export async function apagarDuvida(id, env = {}) {
  if (!String(id).startsWith(PREFIXO_DUVIDA)) return;
  await banco(env).from('config').delete().eq('chave', id);
}

/** A atendente não sabia responder: fica na lista para o dono ensinar. */
export async function anotarDuvida(supabase, { duvida, mensagem }) {
  if (!supabase || !duvida) return;
  try {
    const em = new Date().toISOString();
    await supabase.from('config').insert({
      chave: `${PREFIXO_DUVIDA}${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      valor: { duvida: texto(duvida, 300), mensagem: texto(mensagem, 400), em },
      updated_at: em,
    });
  } catch (err) {
    console.warn('[persona] Dúvida não anotada:', err?.message);
  }
}

export async function lerTreino(env = {}) {
  const supabase = banco(env);
  const ultimas = async (prefixo, limite) => {
    const { data, error } = await supabase.from('config').select('chave, valor, updated_at').like('chave', `${prefixo}%`)
      .order('updated_at', { ascending: false }).limit(limite);
    if (error) throw new Error('Não foi possível carregar as conversas.');
    return data || [];
  };
  const [persona, duvidas, conversas] = await Promise.all([
    lerParaEditar(supabase), ultimas(PREFIXO_DUVIDA, 30), ultimas(PREFIXO_CONVERSA, 15),
  ]);
  return {
    persona,
    duvidas: duvidas.map((d) => ({ id: d.chave, duvida: d.valor?.duvida || '', mensagem: d.valor?.mensagem || '', em: d.valor?.em || d.updated_at })),
    conversas: conversas.map((c) => {
      const quem = c.chave.slice(PREFIXO_CONVERSA.length).replace(/^nome_/, '');
      let contato = quem;
      try { contato = decodeURIComponent(quem); } catch { /* nome cortado no meio de um código: mostra como está */ }
      return { id: c.chave, contato, em: c.updated_at, mensagens: (c.valor?.historico || []).slice(-12).map((m) => ({ de: m.de, texto: m.texto })) };
    }).filter((c) => c.mensagens.length),
  };
}
