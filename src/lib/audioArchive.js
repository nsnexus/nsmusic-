// Arquiva no NOSSO storage o áudio de um pedido PAGO — extraído de
// src/app/api/orders/archive-audio/route.js (04/09/2026) pra ser chamado direto na aprovação do
// pagamento (src/lib/payments.js), não só pelo cron horário do workers/efi-proxy.
//
// Motivo original (continua valendo pro cron, que fica como rede de segurança): a Kie.ai apaga os
// arquivos gerados depois de ~14 dias — está na documentação deles ("files expire after 14 days") —
// e em 28-29/08/2026 ficou pior que isso: as URLs pararam de servir bem antes do prazo. Enquanto o
// áudio mora só lá, todo pedido pago vira um link quebrado com data marcada, e o Vídeo Homenagem
// (que busca o áudio de novo a cada renderização, ver src/lib/videoGenerator.js) fica refém da
// mesma instabilidade.
//
// Achado 04/09/2026: o cron nunca arquivou nada em produção (0 de 43 pedidos pagos recentes tinham
// audioArchivedAt) — provável dessincronia entre o secret configurado no Worker e no app, ou o
// cron trigger não estar na versão realmente publicada do Worker. Em vez de só depender de
// descobrir e consertar isso, o pedido agora arquiva o próprio áudio na hora que o pagamento é
// aprovado — mesmo padrão de efeito colateral isolado já usado pro playback/carta.
//
// 07/09/2026: destino trocado de Firebase Storage pra Cloudflare R2 (binding `nsmusic_media` no
// projeto Pages) — egress do Firebase/GCS custa ~US$0,12/GB, R2 é US$0 de egress, e esse arquivo é
// exatamente o caminho que mais serve bytes repetidos (prévia, download, Vídeo Homenagem buscando
// de novo a cada render). Fallback pro Firebase Storage é mantido só pra ambiente sem o binding
// (ex: antes do primeiro deploy com o binding configurado) — nunca falha por falta de R2.

import { getOrder, updateOrder } from './supabaseDb.js';
import { inspectMp3Buffer, repairMp3XingHeader } from './mp3XingFix.js';

const MIN_AUDIO_BYTES = 100 * 1024;      // 100 KB — abaixo disso não é música de verdade
const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB — teto de segurança

export function isOurStorage(url) {
  return typeof url === 'string' && (
    url.includes('firebasestorage.googleapis.com') ||
    url.includes('.r2.dev') ||
    url.includes('/audios/') // custom domain futuro do R2 também cai aqui pelo path que usamos
  );
}

// Monta as origens a tentar, em ordem, a partir da URL gravada no pedido.
//
// ACHADO 21/09/2026, investigando "archived: 0, failed: 5" hora após hora: os pedidos recentes
// guardam o áudio como `audiostream.kie.ai/stream/<uuid>.mp3`, um endpoint de STREAMING que
// responde **HTTP 200 com corpo VAZIO** para quem baixa direto (medido: 0 bytes). O arquivador
// então achava que a origem era pequena demais e desistia — enquanto a MESMA faixa estava
// inteira em `tempfile.aiquickdraw.com/r/<uuid>.mp3` (medido: 7,4 MB em 2 segundos).
//
// O /api/audio/proxy já fazia essa derivação e por isso os players funcionavam; só o arquivamento
// não sabia, e era justamente ele que precisava salvar o arquivo antes de a Kie.ai apagá-lo.
export function origensParaArquivar(sourceUrl) {
  const url = String(sourceUrl || '').trim();
  if (!url) return [];

  const candidatos = [];
  if (url.includes('unifically.com')) {
    return [url];
  }

  const uuid36 = (url.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i) || [])[1];
  const hex32 = (url.match(/\/([a-f0-9]{32})(?:\.mp3|\?|$)/i) || [])[1];
  const uuid = uuid36 || hex32;

  // musicfile.kie.ai guarda o UUID em base64 no path (ver o comentário equivalente no proxy).
  let uuidDeBase64 = '';
  if (!uuid && url.includes('musicfile.kie.ai')) {
    try {
      const path = new URL(url).pathname.replace(/^\/+/, '').replace(/\.[a-z0-9]+$/i, '');
      const decodificado = atob(path);
      if (/^[a-f0-9-]{36}$/i.test(decodificado)) uuidDeBase64 = decodificado;
    } catch (e) { /* path que não é base64: segue sem derivar */ }
  }

  const id = uuid || uuidDeBase64;
  if (id) {
    // Arquivo direto primeiro. Se tempfile responder 404 HTML, audiostream entrega os ~6 MB completos.
    candidatos.push(`https://tempfile.aiquickdraw.com/r/${id}.mp3`);
    candidatos.push(`https://file.aiquickdraw.com/r/${id}.mp3`);
    candidatos.push(`https://audiostream.kie.ai/stream/${id}.mp3`);
  }
  candidatos.push(url);

  return [...new Set(candidatos)];
}

async function fetchSourceAudio(sourceUrl) {
  // Tenta cada origem derivada; só desiste quando todas falharem. Devolve o motivo da ÚLTIMA
  // tentativa, que é o que aparece no log para investigação.
  const origens = origensParaArquivar(sourceUrl);
  let ultimoMotivo = 'sem_origem';
  let tempfileDeu404 = false;

  for (const origem of origens) {
    // Se tempfile e file.aiquickdraw retornaram 404 na janela imediata pós-complete, aguarda 1.2s e
    // tenta tempfile uma última vez antes de cair no audiostream (que vem sem cabeçalho Xing válido).
    if (origem.includes('audiostream.kie.ai') && tempfileDeu404) {
      const tempfileOrigin = origens.find((u) => u.includes('tempfile.aiquickdraw.com'));
      if (tempfileOrigin) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const retryTempfile = await fetchUmaOrigem(tempfileOrigin);
        if (retryTempfile.ok) return retryTempfile;
      }
    }

    const tentativa = await fetchUmaOrigem(origem);
    if (tentativa.ok) return tentativa;
    if (origem.includes('tempfile.aiquickdraw.com') && tentativa.reason === 'origem_http_404') {
      tempfileDeu404 = true;
    }
    ultimoMotivo = `${tentativa.reason} (${origens.length} origens tentadas)`;
  }
  return { ok: false, reason: ultimoMotivo };
}

async function fetchUmaOrigem(sourceUrl) {
  let res;
  try {
    res = await fetch(sourceUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'audio/mpeg, audio/*, */*' },
      signal: AbortSignal.timeout(45000),
    });
  } catch (err) {
    return { ok: false, reason: `origem_inacessivel: ${err?.message || 'erro desconhecido'}` };
  }

  if (!res.ok) return { ok: false, reason: `origem_http_${res.status}` };

  const contentType = res.headers.get('content-type') || '';
  // A CDN já devolveu HTML/XML de erro com status 200 (incidente 28/08/2026) — sem esta checagem,
  // arquivaríamos uma página de erro achando que era a música.
  if (contentType.includes('text/') || contentType.includes('xml') || contentType.includes('json')) {
    return { ok: false, reason: `origem_nao_audio_${contentType.split(';')[0]}` };
  }

  const contentLengthStr = res.headers.get('content-length');
  const contentLength = contentLengthStr ? parseInt(contentLengthStr, 10) : -1;
  if (contentLength === 0) return { ok: false, reason: 'origem_content_length_zero' };
  if (contentLength > MAX_AUDIO_BYTES) return { ok: false, reason: `origem_muito_grande_${contentLength}b` };

  let buffer;
  try {
    buffer = await res.arrayBuffer();
  } catch (err) {
    // Mesmo achado do /api/audio/proxy (04/09/2026): conexão cortada no meio devolve arquivo
    // truncado sem erro nenhum se só olharmos o primeiro chunk — arrayBuffer() rejeita em vez de
    // devolver parcial, então um erro aqui já É a proteção.
    return { ok: false, reason: `conexao_cortada: ${err?.message || 'erro desconhecido'}` };
  }

  if (buffer.byteLength < MIN_AUDIO_BYTES) return { ok: false, reason: `origem_muito_pequena_${buffer.byteLength}b` };
  if (buffer.byteLength > MAX_AUDIO_BYTES) return { ok: false, reason: `origem_muito_grande_${buffer.byteLength}b` };
  if (contentLength > 0 && buffer.byteLength !== contentLength) {
    return { ok: false, reason: `origem_truncada_${buffer.byteLength}_de_${contentLength}b` };
  }

  let finalBuffer = buffer;
  let xingRepaired = false;
  const isStreamOrigin = sourceUrl.includes('audiostream.kie.ai');
  const mp3Info = inspectMp3Buffer(buffer);
  if (mp3Info.validMp3) {
    if (mp3Info.actualFrames < 50) {
      return { ok: false, reason: `mp3_incompleto_${mp3Info.actualFrames}_frames` };
    }
    if (mp3Info.xingBroken) {
      const fixed = repairMp3XingHeader(buffer);
      if (fixed.repaired) {
        finalBuffer = fixed.buffer;
        xingRepaired = true;
        console.log(`[audioArchive] Xing VBR reparado antes de gravar no R2 (${sourceUrl}): frames=${fixed.info.xingFrames}, bytes=${fixed.info.xingBytes}`);
      }
    }
  }

  return { ok: true, buffer: finalBuffer, fromStream: isStreamOrigin, xingRepaired };
}

/**
 * Copia uma URL externa (Kie.ai/Suno) pro bucket R2 (binding `env.nsmusic_media`) e devolve a URL
 * pública (R2_PUBLIC_URL + destPath). `.put()` do binding R2 aceita ArrayBuffer direto — sem base64,
 * sem REST API, sem timeout manual de upload (roda no mesmo Worker, não é uma chamada HTTP externa).
 */
export async function copyAudioToR2(sourceUrl, destPath, r2Bucket, publicBaseUrl) {
  const fetched = await fetchSourceAudio(sourceUrl);
  if (!fetched.ok) return fetched;

  try {
    await r2Bucket.put(destPath, fetched.buffer, { httpMetadata: { contentType: 'audio/mpeg' } });
  } catch (err) {
    return { ok: false, reason: `r2_put_falhou: ${err?.message || 'erro desconhecido'}` };
  }

  const publicUrl = `${publicBaseUrl.replace(/\/$/, '')}/${destPath}`;
  return {
    ok: true,
    url: publicUrl,
    bytes: fetched.buffer.byteLength,
    fromStream: Boolean(fetched.fromStream),
    xingRepaired: Boolean(fetched.xingRepaired),
  };
}

/**
 * Arquiva TODAS as faixas de um pedido no Cloudflare R2 e devolve o novo array
 * pronto pra gravar em orders/{id}.audioFiles/audioUrl. Faixa já no nosso storage é
 * preservada como está — não recopia (exceto quando opts.forceOverwrite = true).
 *
 * @param {string} orderId
 * @param {string[]} files URLs atuais das faixas (Kie.ai/Suno ou já nossas)
 * @param {{r2Bucket?: object, r2PublicUrl?: string, forceOverwrite?: boolean}} opts
 * @returns {Promise<{files: string[], anyFailure: boolean, anyFromStream: boolean, repairedCount: number, filesCopied: number, bytesCopied: number, destino: string}>}
 */
export async function archiveAudioFiles(orderId, files, opts = {}) {
  const { r2Bucket, r2PublicUrl, forceOverwrite = false } = opts;
  const usaR2 = Boolean(r2Bucket && r2PublicUrl);
  const archived = [];
  let anyFailure = false;
  let anyFromStream = false;
  let repairedCount = 0;
  let filesCopied = 0;
  let bytesCopied = 0;

  for (let i = 0; i < files.length; i++) {
    const source = files[i];
    if (!forceOverwrite && isOurStorage(source)) {
      archived.push(source);
      continue;
    }

    const uuid36 = (source.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i) || [])[1];
    const hex32 = (source.match(/\/([a-f0-9]{32})(?:\.mp3|\?|$)/i) || [])[1];
    const sourceId = uuid36 || hex32;
    const versionSegment = opts.taskId || opts.versionTag || sourceId || 'v1';
    const safeSegment = String(versionSegment).replace(/[^a-zA-Z0-9_-]/g, '_');
    const destPath = `audios/${orderId}/${safeSegment}-v${i + 1}.mp3`;
    const copy = usaR2
      ? await copyAudioToR2(source, destPath, r2Bucket, r2PublicUrl)
      : { ok: false, reason: 'r2_nao_configurado' };

    if (copy.ok) {
      archived.push(copy.url);
      filesCopied++;
      bytesCopied += copy.bytes;
      if (copy.fromStream) anyFromStream = true;
      if (copy.xingRepaired) repairedCount++;
    } else {
      anyFailure = true;
      console.warn(`[audioArchive] Falha ao arquivar faixa ${i + 1} do pedido ${orderId}: ${copy.reason}`);
      archived.push(source);
    }
  }

  return { files: archived, anyFailure, anyFromStream, repairedCount, filesCopied, bytesCopied, destino: 'r2' };
}

/**
 * Copia o áudio do pedido para o nosso storage AGORA, com reserva contra corrida.
 *
 * Extraído de src/lib/payments.js (25/09/2026) para poder ser chamado também no instante em que a
 * música fica pronta — antes de qualquer pagamento. Motivo: a Kie.ai entrega a prévia num endpoint
 * de streaming que morre em poucas horas, e todo o resto (proxy, troca de URL, cron) é remendo em
 * cima de um arquivo que já está sumindo. Copiando na chegada, a música passa a existir no nosso
 * storage desde o primeiro minuto e nada mais depende do prazo deles.
 *
 * Nunca lança: arquivamento é efeito colateral e não pode derrubar a entrega da música nem a
 * aprovação de um pagamento. Falhou, o cron (api/orders/archive-audio) tenta de novo.
 *
 * @returns {Promise<{arquivou: boolean, motivo?: string, files?: string[]}>}
 */
export async function arquivarAudioDoPedido({ orderRef, orderId: explicitOrderId, env = {}, doc: docRef, getDoc, updateDoc, forceOverwrite = false }) {
  const orderId = explicitOrderId || (typeof orderRef === 'string' ? orderRef : orderRef?.id);
  if (!orderId) return { arquivou: false, motivo: 'sem_order_id' };
  try {
    let filesParaArquivar = [];
    let deveArquivar = false;

    let freshData = null;
    if (getDoc && orderRef) {
      const freshSnap = await getDoc(orderRef);
      if (freshSnap.exists()) freshData = freshSnap.data();
    } else {
      freshData = await getOrder(orderId, env);
    }

    if (freshData) {
      filesParaArquivar = Array.isArray(freshData.audioFiles) && freshData.audioFiles.length
        ? freshData.audioFiles
        : [freshData.audioUrl].filter(Boolean);

      // Reserva sequencial: webhook e polling chegam em paralelo e copiariam os mesmos MB duas vezes.
      const temArquivosExternos = filesParaArquivar.some((u) => !isOurStorage(u));
      if (filesParaArquivar.length > 0 && (temArquivosExternos || forceOverwrite) && !freshData.audioArchiving) {
        await updateOrder(orderId, { audioArchiving: true }, env);
        deveArquivar = true;
      }
    }

    if (!deveArquivar) return { arquivou: false, motivo: 'nada_a_fazer' };

    const r2Bucket = env?.nsmusic_media;
    const r2PublicUrl = env?.R2_PUBLIC_URL || process.env.R2_PUBLIC_URL;

    if (!(r2Bucket && r2PublicUrl)) {
      console.warn('[audioArchive] R2 não configurado — áudio não arquivado.');
      await updateOrder(orderId, { audioArchiving: false }, env).catch(() => {});
      return { arquivou: false, motivo: 'sem_destino' };
    }

    const { files: archived, anyFailure, anyFromStream } = await archiveAudioFiles(orderId, filesParaArquivar, {
      r2Bucket,
      r2PublicUrl,
      taskId: freshData.sunoTaskId,
      forceOverwrite,
    });

    // Nunca gravar menos faixas do que o pedido já tinha: a Suno entrega duas versões e o cliente
    // pagou pelas duas (mesma trava de api/orders/refresh-audio, 25/09/2026).
    if (archived.length < filesParaArquivar.length) {
      const failPayload = { audioArchiving: false, audioArchiveFailedAt: new Date().toISOString() };
      await updateOrder(orderId, failPayload, env).catch(() => {});
      return { arquivou: false, motivo: 'copia_parcial' };
    }

    const nowIso = new Date().toISOString();
    const archivePayload = {
      audioFiles: archived,
      audioUrl: archived[0],
      audioArchiving: false,
      audioArchivedFromStream: Boolean(anyFromStream),
      ...(anyFailure
        ? { audioArchiveFailedAt: nowIso }
        : { audioArchivedAt: nowIso, audioArchiveFailedAt: null }),
    };

    await updateOrder(orderId, archivePayload, env);

    return { arquivou: !anyFailure, files: archived };
  } catch (err) {
    console.warn('[audioArchive] Falha ao arquivar áudio na chegada:', err.message);
    try {
      await updateOrder(orderId, { audioArchiving: false }, env);
    } catch (e) {}
    return { arquivou: false, motivo: 'erro' };
  }
}

/**
 * Arquiva as faixas de UMA tarefa de geração (as que acabaram de chegar no callback) e só troca o
 * áudio do pedido se essa tarefa ainda for a vigente (orders.sunoTaskId === taskId).
 *
 * Diferente de arquivarAudioDoPedido, não lê "o áudio que estiver no pedido agora": com duas
 * gerações terminando juntas, isso copiava a música da outra tarefa e a gravava como se fosse esta
 * (07/12/2026 — "Versão 2" em funk tocando o sertanejo da Versão 1).
 *
 * @returns {Promise<{arquivou: boolean, vigente?: boolean, files?: string[], motivo?: string}>}
 */
export async function arquivarFaixasDaTarefa({ orderId, taskId, files = [], env = {}, forceOverwrite = false }) {
  if (!orderId || !taskId) return { arquivou: false, motivo: 'sem_ids' };
  const fontes = (Array.isArray(files) ? files : []).filter(Boolean);
  if (!fontes.length) return { arquivou: false, motivo: 'sem_faixas' };
  if (!forceOverwrite && fontes.every((u) => isOurStorage(u))) return { arquivou: false, motivo: 'nada_a_fazer' };

  const r2Bucket = env?.nsmusic_media;
  const r2PublicUrl = env?.R2_PUBLIC_URL || process.env.R2_PUBLIC_URL;
  if (!(r2Bucket && r2PublicUrl)) {
    console.warn('[audioArchive] R2 não configurado — áudio não arquivado.');
    return { arquivou: false, motivo: 'sem_destino' };
  }

  try {
    // Reserva por tarefa: webhook e polling da MESMA tarefa não copiam duas vezes; tarefas
    // diferentes não se bloqueiam (antes a reserva era do pedido inteiro).
    const antes = await getOrder(orderId, env);
    if (antes?.audioArchiving && antes.audioArchiving === taskId) return { arquivou: false, motivo: 'em_andamento' };
    await updateOrder(orderId, { audioArchiving: taskId }, env);

    const { files: archived, anyFailure, anyFromStream } = await archiveAudioFiles(orderId, fontes, {
      r2Bucket,
      r2PublicUrl,
      taskId,
      forceOverwrite,
    });

    const agora = (await getOrder(orderId, env)) || {};
    const vigente = agora.sunoTaskId === taskId;
    const liberar = agora.audioArchiving === taskId ? { audioArchiving: false } : {};

    if (archived.length < fontes.length) {
      await updateOrder(orderId, { ...liberar, audioArchiveFailedAt: new Date().toISOString() }, env).catch(() => {});
      return { arquivou: false, motivo: 'copia_parcial' };
    }

    const nowIso = new Date().toISOString();
    await updateOrder(orderId, {
      ...liberar,
      ...(vigente ? {
        audioFiles: archived,
        audioUrl: archived[0],
        audioArchivedFromStream: Boolean(anyFromStream),
        ...(anyFailure ? { audioArchiveFailedAt: nowIso } : { audioArchivedAt: nowIso, audioArchiveFailedAt: null }),
      } : {}),
    }, env);

    return { arquivou: !anyFailure, vigente, files: archived };
  } catch (err) {
    console.warn('[audioArchive] Falha ao arquivar as faixas da tarefa:', err.message);
    try { await updateOrder(orderId, { audioArchiving: false }, env); } catch (e) { /* segue */ }
    return { arquivou: false, motivo: 'erro' };
  }
}
