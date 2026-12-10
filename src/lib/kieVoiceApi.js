// Chamadas à Kie.ai usadas pela clonagem de voz. Compartilhado entre a rota /api/admin/voice/task
// (tela de gravação) e a recuperação de links de voz cujo salvamento final falhou.

import { readKieJob } from './kieVoice.js';
import { fetchKie } from './kieFetch.js';

export async function kieRequest(path, apiKey, body) {
  const response = await fetchKie(`https://api.kie.ai/api/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || (data.code !== undefined && Number(data.code) !== 200)) {
    const error = new Error(data.msg || data.message || 'Não foi possível consultar a IA de voz.');
    error.status = response.status === 429 ? 429 : 502;
    error.providerCode = Number(data.code || response.status);
    throw error;
  }
  return data;
}

export const getJob = (taskId, key) => kieRequest(`jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`, key);

/**
 * Situação da criação de uma voz (a tarefa devolvida por create_voice).
 * @returns {Promise<{ state: string, voiceId: string|null, voiceRecordingId: string|null, failMsg?: string, job: object }>}
 */
export async function consultarCriacaoDeVoz(taskId, key, { jobInicial = null, conferirGravacao = true } = {}) {
  let job = jobInicial || readKieJob(await getJob(taskId, key));
  if (conferirGravacao && !['success', 'fail', 'failed'].includes(job.state)) {
    try {
      const ri = await kieRequest(`voice/record-info?taskId=${encodeURIComponent(taskId)}`, key);
      if (ri?.data?.status === 'success') {
        job.state = 'success';
        if (ri.data.voiceId) job.linkedVoiceId = ri.data.voiceId;
      } else if (ri?.data?.status === 'fail') {
        job.state = 'fail';
        job.failMsg = ri.data.errorMessage || ri.data.errorCode || 'Falha na validação de voz';
      }
    } catch (e) {
      // record-info é só um reforço; sem ele vale o estado do job.
    }
  }
  let voiceTaskId = taskId;
  // Clientes antigos consultam o "recibo": segue para a tarefa de validação ligada a ele.
  if (job.model === 'ai-music-api/create-voice' && typeof job.linkedVoiceId === 'string') {
    voiceTaskId = job.linkedVoiceId;
    job = readKieJob(await getJob(voiceTaskId, key));
  }
  const ready = job.state === 'success';
  return {
    state: job.state,
    voiceId: ready ? voiceTaskId : null,
    voiceRecordingId: job.voiceRecordingId || null,
    failMsg: job.failMsg,
    job,
  };
}

/** A Kie avisa no voice/record-info quando a voz expirou (10/12/2026: vozes duravam menos de 1 dia). */
export function mensagemDeVozExpirada(registro) {
  const msg = String(registro?.data?.errorMessage || registro?.errorMessage || '');
  return /expired/i.test(msg) ? msg : null;
}

/**
 * A voz pode ser usada na geração agora? check-voice (grátis) e, se não, o motivo no record-info.
 * disponivel: true | false | null (null = a Kie não respondeu de forma conclusiva, ex.: o 422
 * "suno_user_id is missing" que aparece logo depois de criar a voz).
 */
export async function checarVozDisponivel(voiceId, key) {
  let disponivel = null;
  try {
    const r = await kieRequest('jobs/createTask', key, { model: 'ai-music-api/check-voice', input: { task_id: voiceId } });
    if (typeof r?.data?.isAvailable === 'boolean') disponivel = r.data.isAvailable;
  } catch (e) {
    disponivel = null;
  }
  let expirada = false;
  if (disponivel !== true) {
    try { expirada = Boolean(mensagemDeVozExpirada(await kieRequest(`voice/record-info?taskId=${encodeURIComponent(voiceId)}`, key))); }
    catch (e) { /* record-info é só para explicar o motivo */ }
  }
  return { disponivel, expirada };
}

/**
 * Pede à Kie uma frase de verificação nova para uma voz já existente (grátis). A Kie atualiza a
 * própria tarefa de validação, então o Voice ID não muda: depois o cliente lê a frase e a voz é
 * criada de novo com create-voice no mesmo task_id.
 */
export function regenerarFrase(voiceId, key) {
  return kieRequest('jobs/createTask', key, { model: 'ai-music-api/regenerate-phrase', input: { task_id: voiceId } });
}
