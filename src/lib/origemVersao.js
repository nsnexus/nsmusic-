// De onde veio cada versão da música: o cliente no site, o bot ou o dono pelo painel, e o que o
// cliente pediu (pedido do dono em 21/12/2026). O elo é sempre o taskId da geração. Sem registro,
// diz que não sabe: nunca chuta quem fez.

/** Junta uma geração à lista `geracoesRegistradas` do pedido (as do bot, as automáticas e as do cliente). */
export function comGeracaoRegistrada(pedido, { taskId, por, tipo = null, pedido: texto = null, estilo = null, clima = null }, agora = new Date()) {
  const lista = pedido?.geracoesRegistradas ?? pedido?.extras?.geracoesRegistradas;
  return [...(Array.isArray(lista) ? lista : []), {
    taskId: taskId || null,
    por,
    tipo,
    estilo,
    clima,
    pedido: texto ? String(texto).trim().slice(0, 600) : null,
    em: agora.toISOString(),
  }].slice(-20);
}

/** Grava a origem de uma geração já aceita. Nunca derruba a geração: falhou, a versão fica "sem registro". */
export async function registrarGeracao(orderId, dados, env = {}, deps = {}) {
  try {
    const { getOrder, updateOrder } = deps.updateOrder ? deps : await import('./supabaseDb.js');
    const atual = await getOrder(orderId, env);
    if (atual) await updateOrder(orderId, { geracoesRegistradas: comGeracaoRegistrada(atual, dados) }, env);
  } catch (err) {
    console.warn('[origemVersao] Não registrou a origem da versão:', err?.message);
  }
}

const lista = (pedido, campo) => {
  const v = pedido?.[campo] ?? pedido?.extras?.[campo];
  return Array.isArray(v) ? v.filter(Boolean) : [];
};

/**
 * @param {object} versao item de buildOrderAudioHistory
 * @param {object} pedido
 * @param {Record<string,string>} refeitas nova tarefa → tarefa que falhou e foi refeita sozinha
 * @returns {{por: 'bot'|'painel'|'auto'|'cliente'|null, tipo?: string|null, pedido?: string|null, estilo?: string|null, clima?: string|null, valor?: number|null, txid?: string|null}}
 */
export function origemDaVersao(versao, pedido, refeitas = {}) {
  let taskId = versao?.taskId || null;
  if (String(taskId || '').startsWith('manual_') || versao?.provider === 'manual') return { por: 'painel', tipo: 'mp3' };

  for (let i = 0; taskId && i < 5; i += 1) {
    const id = taskId;
    const ajuste = lista(pedido, 'ajustesAplicados').find((a) => a.taskId === id);
    if (ajuste) {
      return {
        por: 'bot', tipo: ajuste.tipo || null, pedido: ajuste.instrucao || null, estilo: ajuste.estilo || null,
        clima: ajuste.clima || null, valor: Number(ajuste.valor) || null, txid: ajuste.txid || null,
      };
    }
    const reg = lista(pedido, 'geracoesRegistradas').find((g) => g.taskId === id);
    if (reg) return { por: reg.por, tipo: reg.tipo || null, pedido: reg.pedido || null, estilo: reg.estilo || null, clima: reg.clima || null };
    if (lista(pedido, 'geracoesPeloPainel').some((g) => g.taskId === id)) return { por: 'painel', tipo: null };
    // A geração falhou e foi refeita sozinha: vale quem pediu a original.
    taskId = refeitas[id] || null;
  }
  return versao?.version === 1 ? { por: 'cliente', tipo: 'primeira' } : { por: null };
}
