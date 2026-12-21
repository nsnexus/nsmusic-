// Interruptor da API oficial do WhatsApp (Meta Cloud API), no painel → Automação → Frota.
//
//   ativa   = true  → a API oficial manda os avisos de música pronta (link da prévia) e de pagamento;
//                     se ela falhar, os chips da frota/Evolution mandam no lugar.
//   ativa   = false → quem manda é a frota de chips (Evolution, não oficial).
//   reserva = true  → com a oficial desligada, ela ainda entra se TODOS os chips falharem.
//
// Padrão (nada salvo) = ativa false, reserva true: exatamente o comportamento desde 17/12/2026.
// Mora na tabela `config`, chave whatsapp_api_oficial.

import { getSupabaseEdge } from './supabase-edge.js';

export const CHAVE_API_OFICIAL = 'whatsapp_api_oficial';
export const PADRAO_API_OFICIAL = Object.freeze({ ativa: false, reserva: true });
const CACHE_MS = 30 * 1000;
let cache = null; // { valor, em }

export function normalizarApiOficial(v) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    ativa: o.ativa === true,
    reserva: o.reserva !== false,
    atualizadoEm: typeof o.atualizadoEm === 'string' ? o.atualizadoEm : null,
  };
}

/** Lê o interruptor. Nunca lança: sem banco, vale o padrão. */
export async function lerApiOficial(env = {}, { usarCache = true } = {}) {
  if (usarCache && cache && Date.now() - cache.em < CACHE_MS) return cache.valor;
  let valor = { ...PADRAO_API_OFICIAL, atualizadoEm: null };
  try {
    const supabase = getSupabaseEdge(env);
    if (supabase) {
      const { data } = await supabase.from('config').select('valor').eq('chave', CHAVE_API_OFICIAL).maybeSingle();
      if (data?.valor) valor = normalizarApiOficial(data.valor);
    }
  } catch (e) {
    console.warn('[apiOficial] Não deu para ler o interruptor; usando o padrão:', e?.message);
  }
  cache = { valor, em: Date.now() };
  return valor;
}

export async function salvarApiOficial(supabase, { ativa, reserva }) {
  const valor = normalizarApiOficial({ ativa, reserva, atualizadoEm: new Date().toISOString() });
  const { error } = await supabase.from('config').upsert({ chave: CHAVE_API_OFICIAL, valor, updated_at: new Date().toISOString() });
  if (error) throw new Error('Falha ao salvar a configuração da API oficial.');
  cache = { valor, em: Date.now() };
  return valor;
}
