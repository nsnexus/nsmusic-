// Pedido que ficou sem música porque a gravação falhou do nosso lado (crédito da Kie zerado em
// 26/12/2026, das 21:36 às 00:45: 1.005 pedidos). O cliente vê "ainda não ficou pronta" e chama no
// WhatsApp; a atendente conta o que houve e manda gravar de novo na hora.

import { getOrder, updateOrder } from './supabaseDb.js';
import { estaGravando } from './ajusteAtendente.js';

export const MAX_REGRAVACOES = 3;

export function gravacaoFalhou(p) {
  const temMusica = Boolean(p?.audioUrl) || (Array.isArray(p?.audioFiles) && p.audioFiles.some(Boolean));
  return Boolean(p && !p.deletedAt && p.sunoError && !temMusica && !estaGravando(p) && String(p.lyrics || '').trim());
}

const vozClonada = (p) => Boolean(p.isCustomVoice || p.voiceType === 'minha_voz' || p.extras?.isCustomVoice);

/** @returns {Promise<{ok: true, pedido: object} | {ok: false, motivo: 'ja_gravando'|'nao_falhou'|'voz'|'limite'|'falha'}>} */
export async function gravarDeNovo(pedidoId, env = {}, deps = {}) {
  // Relê: o painel pode ter mandado gravar este mesmo pedido há um segundo.
  const p = await (deps.getOrder || getOrder)(pedidoId, env);
  if (!p) return { ok: false, motivo: 'falha' };
  if (estaGravando(p)) return { ok: false, motivo: 'ja_gravando', pedido: p };
  if (!gravacaoFalhou(p)) return { ok: false, motivo: 'nao_falhou', pedido: p };
  if (vozClonada(p)) return { ok: false, motivo: 'voz' };
  const vezes = Number(p.regravacoesDeFalha) || 0;
  if (vezes >= MAX_REGRAVACOES) return { ok: false, motivo: 'limite' };
  await (deps.updateOrder || updateOrder)(p.id, { regravacoesDeFalha: vezes + 1 }, env);
  const regerar = deps.regerarMusica || (await import('./agentTools.js')).regerarMusica;
  const pago = ['PAGO', 'PAGAMENTO_APROVADO'].includes(String(p.paymentStatus || ''));
  // O cliente não recebeu nada: não gasta a cota de regravações dele.
  const r = await regerar(p, { pago, cotaConferida: true, registro: { por: 'bot', tipo: 'falha' } }, env);
  if (!r?.ok) return { ok: false, motivo: 'falha' };
  return { ok: true, pedido: { ...p, sunoError: null, productionStatus: 'GERANDO_AUDIO', sunoRequestedAt: new Date().toISOString() } };
}
