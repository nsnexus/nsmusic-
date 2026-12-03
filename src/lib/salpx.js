// Salpx (www.salpx.com): gateway "New API" que revende a geração da Suno bem mais barato que a Kie
// (¥0,09 por chamada com 2 músicas, ~R$ 0,07, contra ~R$ 0,30 na Kie — 03/12/2026).
// Formato (doc https://www.salpx.com/api-docs#music, fora do /v1):
//   POST /suno/submit/MUSIC  { prompt (letra), tags, title, mv, make_instrumental } → { code, data: "task_xxx" }
//   GET  /suno/fetch/{id}    → status SUBMITTED → IN_PROGRESS → SUCCESS | FAILURE (fail_reason);
//                              data.clips é um OBJETO por clip_id com audio_url, image_url, title, text…
// Não faz cover, persona/voz do cliente nem extend: esses pedidos continuam só na Kie.
// Os arquivos ficam lá ~14 dias — o arquivamento no R2 (audioArchive) cuida dos pagos.
import { readEnvValue } from './envValue.js';

export const PROVIDER_SALPX = 'salpx';
const BASE = 'https://www.salpx.com';
const MODELOS = new Set(['V6', 'V6_MINI', 'V6_WILD']);

export function chaveSalpx(env = {}) {
  return readEnvValue(env, 'SALPX_API_KEY');
}

function modelo(env) {
  const m = String(readEnvValue(env, 'SALPX_SUNO_MODEL') || 'V6').toUpperCase();
  return MODELOS.has(m) ? m : 'V6';
}

/** Corpo do pedido de música (letra pronta + estilo = modo personalizado). */
export function montarPedidoSalpx({ prompt, tags, title }, env = {}) {
  return {
    prompt: String(prompt || '').slice(0, 5000),
    tags: String(tags || '').slice(0, 900),
    title: String(title || '').slice(0, 80) || 'NS Music',
    mv: modelo(env),
    make_instrumental: false,
  };
}

/**
 * Envia a geração. Nunca lança.
 * @returns {Promise<{ok:true, taskId:string} | {ok:false, status:number, error:string}>}
 */
export async function enviarParaSalpx(dados, env = {}, fetcher = fetch) {
  const key = chaveSalpx(env);
  if (!key) return { ok: false, status: 500, error: 'Configuração ausente: SALPX_API_KEY não definida no servidor.' };
  try {
    const res = await fetcher(`${BASE}/suno/submit/MUSIC`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(montarPedidoSalpx(dados, env)),
      signal: AbortSignal.timeout(20000),
    });
    const json = await res.json().catch(() => ({}));
    const taskId = typeof json?.data === 'string' ? json.data : (json?.data?.task_id || json?.task_id || '');
    if (!res.ok || String(json?.code || '').toLowerCase() !== 'success' || !taskId) {
      const msg = String(json?.message || json?.msg || json?.error?.message || `HTTP ${res.status}`).slice(0, 160);
      return { ok: false, status: res.status === 402 || /quota|余额|insufficient|额度/i.test(msg) ? 402 : (res.ok ? 502 : res.status), error: `Salpx recusou: ${msg}` };
    }
    return { ok: true, taskId };
  } catch (err) {
    return { ok: false, status: 504, error: `Salpx não respondeu (${err?.name || 'erro'})` };
  }
}

/** Resposta do /suno/fetch → formato que extractAudioTracks / updateTaskResult entendem. */
export function normalizarResultadoSalpx(json, taskId) {
  const tarefa = json?.data && typeof json.data === 'object' ? json.data : (json || {});
  const status = String(tarefa.status || '').toUpperCase();
  const brutos = tarefa.clips || tarefa.data?.clips || tarefa.data || {};
  const lista = Array.isArray(brutos) ? brutos : Object.entries(brutos).map(([id, c]) => ({ id, ...(c || {}) }));
  const faixas = lista
    .filter((c) => typeof c?.audio_url === 'string' && /^https:\/\//.test(c.audio_url))
    .map((c) => ({
      id: c.id || c.clip_id || '',
      audio_url: c.audio_url,
      audioUrl: c.audio_url,
      image_url: c.image_url || '',
      imageUrl: c.image_url || '',
      title: c.title || '',
      duration: Number(c?.metadata?.duration) || undefined,
      prompt: c.text || '',
      tags: c?.metadata?.tags || '',
    }));
  let estado = 'gerando';
  if (status === 'SUCCESS' && faixas.length > 0) estado = 'pronto';
  else if (status === 'FAILURE' || status === 'FAILED') estado = 'falhou';
  return {
    estado,
    status,
    progresso: tarefa.progress || null,
    motivo: String(tarefa.fail_reason || tarefa.failReason || '').slice(0, 160),
    faixas,
    resultado: { provider: PROVIDER_SALPX, taskId, status, data: faixas },
  };
}

/**
 * Situação da tarefa. Nunca lança.
 * @returns {Promise<{estado:'pronto'|'gerando'|'falhou'|'erro', http?:number, motivo?:string, faixas?:Array, resultado?:object}>}
 */
export async function consultarSalpx(taskId, env = {}, fetcher = fetch) {
  const key = chaveSalpx(env);
  if (!key) return { estado: 'erro', http: 500, motivo: 'sem_chave' };
  try {
    const res = await fetcher(`${BASE}/suno/fetch/${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { estado: 'erro', http: res.status, motivo: `http_${res.status}` };
    const json = await res.json().catch(() => null);
    if (!json) return { estado: 'erro', http: 502, motivo: 'resposta_invalida' };
    return normalizarResultadoSalpx(json, taskId);
  } catch (err) {
    return { estado: 'erro', http: 504, motivo: err?.name || 'rede' };
  }
}
