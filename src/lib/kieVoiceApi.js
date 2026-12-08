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
