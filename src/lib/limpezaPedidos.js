// Limpeza de pedidos não pagos (e dos arquivos deles no R2). Usada pela rota /api/orders/cleanup
// (cron diário) e, em lotes menores, pela fase de música do /api/orders/reconcile (a cada ~15 min):
// com centenas de pedidos não pagos por dia, 40 por dia não dava conta (01/12/2026).
import { getSupabaseEdge } from './supabase-edge';
import { updateOrder } from './supabaseDb';
import { mapSupabaseOrderToFirestore } from './supabaseSync';
import { consolidateOrders } from './stats';
import { apagarAudiosDoPedido, apagarPedidosNaoPagos, pedidoProtegido } from './limpezaR2';

const RETENTION_DAYS = 10;
const STALE_PHOTO_HOURS = 48;
const MAX_PHOTO_ORDERS_PER_RUN = 30;
const MAX_ORDERS_PER_RUN = 150;

function readEnv(env, name) {
  return String((env && env[name]) || process.env[name] || '').trim();
}

async function deleteStorageFile(rawUrl, env = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;

  // Cloudflare R2
  if (env?.nsmusic_media && rawUrl.includes(readEnv(env, 'R2_PUBLIC_URL'))) {
    try {
      const parsed = new URL(rawUrl);
      const key = parsed.pathname.replace(/^\/+/, '');
      await env.nsmusic_media.delete(key);
      return true;
    } catch (e) {
      console.warn('[cleanup] Erro ao deletar de R2:', e.message);
      return false;
    }
  }

  // Firebase legacy
  if (rawUrl.includes('firebasestorage.googleapis.com')) {
    try {
      const parsed = new URL(rawUrl);
      const deleteUrl = `${parsed.origin}${parsed.pathname}`;
      const res = await fetch(deleteUrl, { method: 'DELETE', signal: AbortSignal.timeout(10000) });
      return res.ok || res.status === 404;
    } catch (err) {
      console.warn('[cleanup] Falha ao apagar arquivo do Storage:', err.message);
      return false;
    }
  }

  return false;
}

function collectStorageUrls(order) {
  const urls = [];
  if (order?.coverUrl) urls.push(order.coverUrl);
  if (order?.videoUrl) urls.push(order.videoUrl);
  if (Array.isArray(order?.slideshowImages)) urls.push(...order.slideshowImages);
  if (Array.isArray(order?.existingPhotos)) urls.push(...order.existingPhotos);
  return urls.filter((u) => typeof u === 'string');
}

function extractPhotoTimestamp(rawUrl) {
  try {
    const decodedPath = decodeURIComponent(new URL(rawUrl).pathname);
    const match = decodedPath.match(/\/photos\/(\d{10,})_/);
    return match ? Number(match[1]) : null;
  } catch (e) {
    return null;
  }
}

export async function cleanupStalePhotos(env, { dryRun }) {
  const result = { checked: 0, ordersCleaned: 0, filesDeleted: 0, errors: 0, dryRun };
  const supabase = getSupabaseEdge(env);
  if (!supabase) return { ...result, error: 'Supabase não inicializado' };

  let orders = [];
  try {
    const { data, error } = await supabase
      .from('orders')
      .select('*')
      .in('video_status', ['GERANDO', 'ERRO'])
      .is('deleted_at', null)
      .limit(MAX_PHOTO_ORDERS_PER_RUN);

    if (error) throw error;
    orders = (data || []).map(mapSupabaseOrderToFirestore);
  } catch (err) {
    console.warn('[cleanup] Falha ao listar pedidos com fotos pendentes:', err.message);
    return { ...result, error: err?.message || 'consulta_falhou' };
  }

  const cutoffMs = Date.now() - STALE_PHOTO_HOURS * 60 * 60 * 1000;

  for (const data of orders) {
    const photos = Array.isArray(data.slideshowImages) ? data.slideshowImages.filter((u) => typeof u === 'string') : [];
    if (photos.length === 0) continue;

    if (data.hasRetrospectivaAccess || data.retrospectivaAddonPaid) continue;

    const isStale = photos.every((url) => {
      const ts = extractPhotoTimestamp(url);
      return ts === null || ts < cutoffMs;
    });
    if (!isStale) continue;

    result.checked++;
    if (dryRun) continue;

    let allDeleted = true;
    for (const url of photos) {
      const ok = await deleteStorageFile(url, env);
      if (ok) result.filesDeleted++; else allDeleted = false;
    }

    if (allDeleted) {
      try {
        await updateOrder(data.id, {
          slideshowImages: [],
          updatedAt: new Date().toISOString(),
        }, env);
        result.ordersCleaned++;
      } catch (err) {
        result.errors++;
        console.warn(`[cleanup] Falha ao limpar slideshowImages do pedido ${data.id}:`, err.message);
      }
    } else {
      result.errors++;
    }
  }

  if (dryRun) result.wouldClean = result.checked;
  return result;
}

/**
 * Pedidos NÃO pagos com mais de 10 dias, os mais antigos primeiro.
 *
 * Até 21/12/2026 a consulta trazia os N primeiros pedidos antigos, pagos ou não, e os pagos ficam para
 * sempre: quando os N primeiros eram todos pagos, a limpeza não achava mais nada para apagar e o
 * armazenamento só crescia. O filtro de pago agora vai na própria consulta.
 */
async function buscarVencidos(supabase, cutoffIso, limite) {
  const vencidos = [];
  let desde = null;
  for (let pagina = 0; pagina < 5 && vencidos.length < limite; pagina += 1) {
    let q = supabase.from('orders').select('*')
      .lt('created_at', cutoffIso)
      .is('deleted_at', null)
      .is('paid_at', null)
      .neq('payment_status', 'PAGO')
      .neq('payment_status', 'PAGAMENTO_APROVADO')
      .neq('production_status', 'CONFIG')
      .neq('production_status', 'RASCUNHO')
      .is('has_video_access', false)
      .is('has_playback_access', false);
    if (desde) q = q.gt('created_at', desde);
    const { data, error } = await q.order('created_at', { ascending: true }).limit(limite);
    if (error) throw error;
    const linhas = data || [];
    // Bônus, adicional pago etc. ficam (pedidoProtegido); a página seguinte continua depois deles.
    vencidos.push(...linhas.filter((r) => !/^(config_|session_)/.test(r.id) && !pedidoProtegido(r)));
    if (linhas.length < limite) break;
    desde = linhas[linhas.length - 1].created_at;
  }
  return vencidos.slice(0, limite);
}

export async function runCleanup(env, { dryRun, limite = MAX_ORDERS_PER_RUN }) {
  const cutoffIso = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const result = {
    cutoff: cutoffIso,
    retentionDays: RETENTION_DAYS,
    dryRun,
    found: 0,
    consolidated: 0,
    ordersDeleted: 0,
    filesDeleted: 0,
    audioFilesDeleted: 0,
    audioBytesDeleted: 0,
    errors: 0,
  };

  const supabase = getSupabaseEdge(env);
  if (!supabase) return { ...result, error: 'Supabase não inicializado' };

  let linhas;
  try {
    linhas = await buscarVencidos(supabase, cutoffIso, limite);
  } catch (err) {
    console.error('[cleanup] Falha ao listar pedidos antigos:', err?.message);
    return { ...result, error: 'consulta_falhou' };
  }
  result.found = linhas.length;
  if (!linhas.length) return result;
  if (dryRun) return { ...result, wouldDelete: linhas.length };

  // Primeiro o banco (que recusa quem pagou no meio do caminho), depois os arquivos de quem saiu.
  const saiu = new Set(await apagarPedidosNaoPagos(supabase, linhas.map((l) => l.id)));
  const apagados = linhas.filter((l) => saiu.has(l.id)).map(mapSupabaseOrderToFirestore);
  result.ordersDeleted = apagados.length;
  result.errors = linhas.length - apagados.length;

  for (let i = 0; i < apagados.length; i += 6) {
    await Promise.all(apagados.slice(i, i + 6).map(async (o) => {
      for (const url of collectStorageUrls(o)) {
        if (await deleteStorageFile(url, env)) result.filesDeleted += 1;
      }
      const audios = await apagarAudiosDoPedido(env?.nsmusic_media, o.id);
      result.audioFilesDeleted += audios.arquivos;
      result.audioBytesDeleted += audios.bytes;
    }));
  }

  const novos = apagados.filter((o) => !o.statsConsolidated);
  if (novos.length) {
    const stats = await consolidateOrders(novos, env);
    if (stats.error) console.warn('[cleanup] Totais dos pedidos apagados não foram somados.');
    else result.consolidated = stats.consolidated;
  }
  return result;
}
