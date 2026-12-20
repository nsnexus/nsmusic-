if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = class WebSocketPolyfill {};
}
import { createClient } from '@supabase/supabase-js';

/**
 * Constrói o objeto de atualização compatível com o schema do Postgres do Supabase.
 */
export function buildOrderUpdates(params = {}) {
  const nowIso = new Date().toISOString();
  const updates = {
    updated_at: nowIso,
  };

  if (params.status) {
    updates.video_status = params.status;
  }
  if (params.videoUrl !== undefined) {
    updates.video_url = params.videoUrl;
  }
  if (params.error !== undefined) {
    updates.video_error = params.error ? String(params.error) : null;
  } else if (params.status === 'CONCLUIDO') {
    updates.video_error = null;
  }

  // Suporte a campos de karaokê
  if (params.karaokeStatus !== undefined) {
    updates.karaoke_status = params.karaokeStatus;
  }
  if (params.karaokeProgress !== undefined) {
    updates.karaoke_progress = params.karaokeProgress;
  }
  if (params.karaokeUrl !== undefined) {
    updates.karaoke_url = params.karaokeUrl;
  }
  if (params.karaokeError !== undefined) {
    updates.karaoke_error = params.karaokeError;
  } else if (params.karaokeStatus === 'CONCLUIDO') {
    updates.karaoke_error = null;
  }
  if (params.hasKaraokeAccess !== undefined) {
    updates.has_karaoke_access = params.hasKaraokeAccess;
  }

  // Playback (separação de voz com Demucs)
  if (params.playbackStatus !== undefined) {
    updates.playback_status = params.playbackStatus;
  }
  if (params.playbackUrl !== undefined) {
    updates.playback_url = params.playbackUrl;
  }
  if (params.playbackError !== undefined) {
    updates.playback_error = params.playbackError ? String(params.playbackError) : null;
  }

  return updates;
}

let cachedSupabase = null;

function getSupabase(config = process.env) {
  const url = config.SUPABASE_URL;
  const key = config.SUPABASE_SERVICE_ROLE_KEY || config.SUPABASE_ANON_KEY;
  if (!url || !key) {
    return null;
  }
  if (!cachedSupabase) {
    cachedSupabase = createClient(url, key, { auth: { persistSession: false } });
  }
  return cachedSupabase;
}

/**
 * Atualiza o status e detalhes do vídeo no pedido no Supabase.
 *
 * @param {string} orderId - ID do pedido
 * @param {Object} params - { status, progress, videoUrl, error }
 * @param {Object} [config] - Configurações de ambiente
 */
export async function updateOrderStatus(orderId, params, config = process.env) {
  if (!orderId) {
    throw new Error('ID do pedido obrigatório');
  }

  const updates = buildOrderUpdates(params);
  const supabase = getSupabase(config);

  if (!supabase) {
    console.warn(`[OrderUpdater] Supabase não configurado. Pulo de persistência para o pedido ${orderId}`);
    return updates;
  }

  try {
    const extrasPatch = {
      ...(params.previewVideoUrl !== undefined ? { previewVideoUrl: params.previewVideoUrl } : {}),
      ...(params.previewVideoStatus !== undefined ? { previewVideoStatus: params.previewVideoStatus } : {}),
      ...(params.extras && typeof params.extras === 'object' ? params.extras : {}),
    };
    if (Object.keys(extrasPatch).length) {
      const { data: cur } = await supabase.from('orders').select('extras').eq('id', orderId).maybeSingle();
      const curExtras = (cur?.extras && typeof cur.extras === 'object') ? cur.extras : {};
      updates.extras = { ...curExtras, ...extrasPatch };
    }

    const isOrderNumber = typeof orderId === 'string' && orderId.startsWith('NS-');
    const query = isOrderNumber
      ? supabase.from('orders').update(updates).eq('order_number', orderId)
      : supabase.from('orders').update(updates).eq('id', orderId);
    const { data, error } = await query;

    if (error) {
      console.error(`[OrderUpdater] Erro ao atualizar pedido ${orderId} no Supabase:`, error);
      throw error;
    }

    const statusResumo = updates.video_status
      || (updates.karaoke_status ? `karaoke=${updates.karaoke_status}${updates.karaoke_progress !== undefined ? ` (${updates.karaoke_progress}%)` : ''}` : null)
      || (params.previewVideoStatus ? `preview=${params.previewVideoStatus}` : null)
      || 'atualizado';
    console.log(`[OrderUpdater] Pedido ${orderId} atualizado no Supabase -> status: ${statusResumo}`);
    return data;
  } catch (err) {
    console.error(`[OrderUpdater] Falha na chamada ao Supabase para o pedido ${orderId}:`, err?.message);
    throw err;
  }
}
