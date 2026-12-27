import { fetchKie } from './kieFetch.js';

/** Créditos disponíveis na Kie. Lança com mensagem legível quando não consegue ler. */
export async function lerSaldoKie(env = {}) {
  const chave = env.KIE_API_KEY || process.env.KIE_API_KEY;
  if (!chave) throw new Error('KIE_API_KEY não configurada no servidor.');
  const res = await fetchKie('https://api.kie.ai/api/v1/chat/credit', {
    method: 'GET',
    headers: { Authorization: `Bearer ${chave}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  const json = res.ok ? await res.json().catch(() => null) : null;
  const saldo = json?.code === 200 && json.data !== null && json.data !== undefined && json.data !== '' ? Number(json.data) : NaN;
  // Nunca trocar falha por 0: o widget avisaria que zerou sem ter zerado.
  if (!Number.isFinite(saldo)) throw new Error(`Kie não informou o saldo (HTTP ${res.status}).`);
  return Math.floor(saldo);
}
