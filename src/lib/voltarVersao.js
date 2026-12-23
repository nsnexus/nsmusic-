// "Não gostei do ajuste, quero a original": põe de volta uma versão já gravada (pedido do dono em
// 23/12/2026). Mesmo efeito do botão "Restaurar esta Versão" do painel: não grava nada, não custa
// nada e pode ser desfeito. Além do áudio, volta a letra que aquela versão canta.

import { buildOrderAudioHistory } from './audioHistory.js';
import { letraComparavel } from './agentTools.js';
import { estaGravando } from './ajusteAtendente.js';
import { getSupabaseEdge } from './supabase-edge.js';
import { getOrder, updateOrder } from './supabaseDb.js';

/** Versões da mais antiga para a mais nova, com a que está TOCANDO marcada só pelo áudio. */
export async function versoesDoPedido(pedido, env = {}) {
  const supabase = getSupabaseEdge(env);
  if (!supabase) throw new Error('banco indisponível');
  const { data, error } = await supabase.from('suno_tasks')
    .select('id, order_id, status, provider, created_at, result').eq('order_id', pedido.id).eq('status', 'COMPLETED');
  if (error) throw new Error('versões indisponíveis');
  const tocando = pedido.audioFiles?.[0] || pedido.audioUrl;
  return buildOrderAudioHistory(pedido, data || [])
    .map((v) => ({ ...v, active: v.audioFiles.includes(tocando) }))
    .sort((a, b) => a.version - b.version);
}

/** "original" = a primeira; "anterior" = a que veio antes da que está tocando; ou o número. */
export function escolherVersao(versoes, qual) {
  const q = String(qual ?? '').toLowerCase().trim();
  if (/^\d+$/.test(q)) return versoes.find((v) => v.version === Number(q)) || null;
  if (q === 'original') return versoes[0] || null;
  if (q === 'anterior') {
    const i = versoes.findIndex((v) => v.active);
    return i > 0 ? versoes[i - 1] : null;
  }
  return null;
}

async function linkFunciona(url, fetchImpl) {
  try {
    const res = await fetchImpl(url, { headers: { Range: 'bytes=0-1' }, signal: AbortSignal.timeout(6000) });
    await res.body?.cancel?.();
    return res.ok;
  } catch {
    return false;
  }
}

/** @returns {Promise<{ok: true, pedido: object, versao: number, total: number} | {ok: false, motivo: string, total?: number}>} */
export async function voltarVersao(pedidoId, qual, env = {}, { fetchImpl = fetch } = {}) {
  const pedido = await getOrder(pedidoId, env);
  if (!pedido) return { ok: false, motivo: 'banco' };
  if (estaGravando(pedido)) return { ok: false, motivo: 'gravando' };
  const versoes = await versoesDoPedido(pedido, env);
  const total = versoes.length;
  if (total < 2) return { ok: false, motivo: 'uma_versao', total };
  const alvo = escolherVersao(versoes, qual);
  if (!alvo) return { ok: false, motivo: 'qual_versao', total };
  if (alvo.active) return { ok: false, motivo: 'ja_e_essa', total };
  const audioFiles = alvo.audioFiles.filter((u) => /^https?:\/\//i.test(String(u))).slice(0, 2);
  // Link antigo do provedor expira: trocar por um áudio que não toca deixaria o cliente sem música.
  if (!audioFiles.length || !(await linkFunciona(audioFiles[0], fetchImpl))) return { ok: false, motivo: 'audio_perdido', total };

  const letra = String(alvo.lyrics || '').trim();
  const mudancas = {
    audioUrl: audioFiles[0],
    audioFiles,
    audioHistory: versoes.map((v) => ({ ...v, active: v.id === alvo.id })).reverse(),
    ...(letra.length >= 40 && letraComparavel(letra) !== letraComparavel(pedido.lyrics) ? { lyrics: letra } : {}),
    // Faixa escolhida para a página da homenagem era da versão que saiu: volta ao padrão.
    ...(pedido.homenagemMusicaUrl && !audioFiles.includes(pedido.homenagemMusicaUrl) ? { homenagemMusicaUrl: null } : {}),
  };
  await updateOrder(pedido.id, mudancas, env);
  return { ok: true, pedido: { ...pedido, ...mudancas }, versao: alvo.version, total };
}
