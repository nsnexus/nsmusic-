// Frase de confirmação da voz clonada, usada pelas duas telas de gravação (entrega e link /voz).
//
// 25/12/2026: a Kie recusou a leitura de uma cliente e a tela mandava a MESMA tarefa de novo. Tarefa
// recusada fica "fail" para sempre, então toda tentativa seguinte dava erro na hora. Recusou: pede uma
// frase nova com a amostra que a pessoa já cantou.

/** A frase leva uns 5 s. Gravação longa (cantar de novo, repetir) é recusada pela Kie. */
export const MAX_SEGUNDOS_FRASE = 15;

const GENERICO = 'Não foi possível processar sua voz agora. Tente novamente em instantes.';

/** Recusa da leitura: esta frase não serve mais. */
export class FraseRecusada extends Error {}

/** Texto para o cliente. Erro do navegador (rede, resposta quebrada) não faz sentido para ele. */
export function mensagemDeVoz(err) {
  const doNavegador = ['TypeError', 'SyntaxError', 'AbortError', 'TimeoutError', 'NetworkError'].includes(err?.name);
  return doNavegador || !err?.message ? GENERICO : err.message;
}

/** A Kie responde em inglês; aqui só o que ajuda a pessoa a acertar. */
export function motivoDaRecusa(failMsg = '') {
  if (/expired/i.test(failMsg)) return 'A frase venceu antes de ser confirmada.';
  if (/silen|no (?:voice|speech|vocal)|too (?:short|quiet|low)/i.test(failMsg)) return 'A IA quase não ouviu a sua voz.';
  return 'A IA não reconheceu a leitura da frase.';
}

export const COMO_LER = 'Leia só a frase, uma vez, falando normal (sem cantar), num lugar silencioso, e pare a gravação.';

/** Pede a frase e espera ficar pronta. @returns {Promise<{taskId: string, frase: string}>} */
export async function pedirFrase(voiceUrl, vocalEnd = 30, { fetchImpl = fetch, espera = 2000, tentativas = 20 } = {}) {
  const res = await fetchImpl('/api/admin/voice/task', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'request_phrase', voiceUrl, vocalStart: 0, vocalEnd, language: 'pt' }),
  });
  const pedido = await res.json().catch(() => ({}));
  if (!res.ok || !pedido.taskId) throw new Error(pedido.error || 'Não foi possível gerar a frase agora. Tente novamente em instantes.');
  for (let i = 0; i < tentativas; i++) {
    await new Promise((r) => setTimeout(r, espera));
    const c = await fetchImpl(`/api/admin/voice/task?taskId=${encodeURIComponent(pedido.taskId)}&type=phrase`);
    const d = await c.json().catch(() => ({}));
    if (!c.ok) throw new Error(d.error || 'Não foi possível consultar a frase agora.');
    if (d.state === 'fail') throw new Error('A IA não conseguiu usar a sua amostra cantada. Grave de novo, cantando num lugar silencioso, sem música de fundo.');
    if (d.phrase) return { taskId: pedido.taskId, frase: d.phrase };
  }
  throw new Error('A frase ainda não ficou pronta. Tente novamente em instantes.');
}
