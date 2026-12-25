import { reservarEnvioUnico, confirmarEnvioUnico, liberarEnvioUnico } from './envioUnico.js';
import { getOrder, updateOrder, getSunoTask, saveSunoTask } from './supabaseDb.js';
import { sendMusicReadyTemplate } from './whatsapp.js';
import { resolveDeliveryUrl } from './whatsappTemplates.js';

export const getTask = async (taskId, env = {}) => {
  if (!taskId) return null;
  return getSunoTask(taskId, env);
};

/**
 * Salva ou atualiza uma tarefa da Suno no Supabase.
 * @param {string} taskId
 * @param {string} status
 * @param {object} [result]
 * @param {string} [orderId]
 * @param {object} [extra]
 * @param {object} [env]
 */
export const saveTask = async (taskId, status, result = null, orderId = null, extra = {}, env = {}) => {
  return saveSunoTask(taskId, status, result, orderId, extra, env);
};

import { extractAudioTracks } from './audioTracks.js';
export { extractAudioTracks };

// Depois disso a segunda gravação é dada como perdida (a normal leva uns 5 min).
const ESPERA_SEGUNDA_MS = 20 * 60 * 1000;

export const updateTaskResult = async (taskId, result, overrideOrderId = null, env = {}) => {
  try {
    let orderId = overrideOrderId;
    if (!orderId) {
      const task = await getSunoTask(taskId, env);
      if (task?.orderId) {
        orderId = task.orderId;
      }
    }

    if (!orderId) {
      try {
        const { getSupabaseEdge } = await import('./supabase-edge.js');
        const supabase = getSupabaseEdge(env);
        if (supabase) {
          const { data: ordRow } = await supabase
            .from('orders')
            .select('id')
            .eq('suno_task_id', taskId)
            .maybeSingle();
          if (ordRow?.id) {
            orderId = ordRow.id;
          }
        }
      } catch (e) {}
    }

    await saveSunoTask(taskId, 'COMPLETED', result, orderId || null, {}, env);

    const tracks = extractAudioTracks(result);

    if (orderId && tracks.length > 0) {
      const primaryAudio = tracks[0].audio_url;
      const audioFiles = tracks.map(t => t.audio_url).filter(Boolean);
      const audioIds = tracks.map(t => t.trackId).filter(Boolean);

      const orderData = (await getOrder(orderId, env)) || {};

      // D04: Proteção contra corridas de tarefas antigas sobrepostas
      let isOlderTask = false;
      const historyHasTask = Array.isArray(orderData.audioHistory) &&
        orderData.audioHistory.some(h => h.taskId === taskId && !h.active);

      // Só pode ser considerada tarefa defasada se o pedido JÁ POSSUI áudio ativo gravado
      const jaTemAudioAtivo = Boolean(orderData.audioUrl || (Array.isArray(orderData.audioFiles) && orderData.audioFiles.length > 0));

      // Gravação pedida por um ajuste pago (chat de suporte) é sempre a versão que o cliente quer:
      // nunca é "tarefa defasada", mesmo que outra tarefa tenha sido registrada no pedido depois
      // (26/11/2026: a versão ajustada ficava só no histórico e o pedido seguia com a antiga).
      const ehGravacaoDeAjuste = (Array.isArray(orderData.ajustesAplicados) ? orderData.ajustesAplicados : [])
        .some((a) => a?.taskId && a.taskId === taskId);

      // Tarefa substituída por uma geração pedida depois (suno.js:tarefasSubstituidasAoIniciar):
      // mesmo chegando primeiro, ela não pode virar a música do pedido (07/12/2026).
      const foiSubstituida = (Array.isArray(orderData.tarefasSubstituidas) ? orderData.tarefasSubstituidas : [])
        .includes(taskId);

      // Substituída, mas o pedido ainda não tem música nenhuma: ela entra, senão o cliente paga e fica
      // em "Preparando os arquivos" se a segunda gravação não vier (25/12/2026, dois pedidos pagos).
      // Com a segunda em andamento ela é provisória: `sunoTaskId` e o status continuam da segunda,
      // que troca a música quando chegar. Se a segunda já entregou, vale a dela.
      let provisoria = false;
      let salvaSemMusica = false;
      if (foiSubstituida && !jaTemAudioAtivo && !ehGravacaoDeAjuste) {
        const segunda = orderData.sunoTaskId && orderData.sunoTaskId !== taskId
          ? await getSunoTask(orderData.sunoTaskId, env).catch(() => null)
          : null;
        salvaSemMusica = !(segunda?.status === 'COMPLETED' && extractAudioTracks(segunda.result).length > 0);
        provisoria = salvaSemMusica
          && (orderData.productionStatus === 'GERANDO_AUDIO' || Boolean(orderData.gerandoNovaVersao))
          && Date.now() - (Date.parse(orderData.sunoRequestedAt || '') || 0) < ESPERA_SEGUNDA_MS;
      }

      if (ehGravacaoDeAjuste || salvaSemMusica) {
        isOlderTask = false;
      } else if (foiSubstituida) {
        isOlderTask = true;
      } else if (historyHasTask && jaTemAudioAtivo) {
        isOlderTask = true;
      } else if (orderData.sunoTaskId && orderData.sunoTaskId !== taskId && jaTemAudioAtivo) {
        if (orderData.productionStatus === 'GERANDO_AUDIO' || orderData.gerandoNovaVersao) {
          // O pedido está gerando ativamente orderData.sunoTaskId; este callback de outro taskId é defasado
          isOlderTask = true;
        } else {
          // Checar se taskId foi criado antes da tarefa atual
          try {
            const incomingTask = await getTask(taskId, env);
            const currentTask = await getTask(orderData.sunoTaskId, env);
            const incomingTime = incomingTask?.createdAt || incomingTask?.updatedAt;
            const currentTime = currentTask?.createdAt || currentTask?.updatedAt || orderData.sunoRequestedAt;
            if (incomingTime && currentTime && new Date(incomingTime) < new Date(currentTime)) {
              isOlderTask = true;
            }
          } catch (e) {}
        }
      }

      if (isOlderTask) {
        console.log(`[db] Callback da tarefa defasada ${taskId} recebido para pedido ${orderId}. Gravando apenas no histórico sem alterar áudio ativo.`);
        const { appendAudioHistory } = await import('./audioHistory.js');
        const updatedHistory = appendAudioHistory(orderData, tracks, taskId, 'suno');
        const nonActiveHistory = (updatedHistory || []).map(h => (h.taskId === taskId ? { ...h, active: false } : h));
        await updateOrder(orderId, {
          audioHistory: nonActiveHistory,
          updatedAt: new Date().toISOString()
        }, env);
        return;
      }

      const { isOurStorage } = await import('./audioArchive.js');
      const orderTemAudioNosso = isOurStorage(orderData.audioUrl)
        || (Array.isArray(orderData.audioFiles) && orderData.audioFiles.length > 0 && isOurStorage(orderData.audioFiles[0]));

      const isNovoTrack = Boolean(
        audioIds.length > 0 &&
        Array.isArray(orderData.audioIds) &&
        orderData.audioIds.length > 0 &&
        orderData.audioIds[0] !== audioIds[0]
      );

      // A leitura mostra AUDIO_GERADO durante uma regeração de pedido que já tem música
      // (supabaseSync); sem olhar gerandoNovaVersao, a versão nova chegava, entrava no histórico como
      // "Versão 2" e o pedido seguia tocando a antiga (07/12/2026).
      const isAguardandoNovaGeracao = orderData.productionStatus === 'GERANDO_AUDIO'
        || orderData.productionStatus === 'EM_PRODUCAO'
        || Boolean(orderData.gerandoNovaVersao);
      const isNovaTarefa = Boolean(orderData.sunoTaskId && orderData.sunoTaskId !== taskId);
      const incomingIsFinalizedNonStream = Boolean(
        primaryAudio &&
        !primaryAudio.includes('audiostream.kie.ai') &&
        !isOurStorage(primaryAudio)
      );
      const wasArchivedFromStream = Boolean(orderData.audioArchivedFromStream || orderData.extras?.audioArchivedFromStream);
      const shouldUpgradeFromStream = Boolean(wasArchivedFromStream && incomingIsFinalizedNonStream);

      const isRegeracao = ehGravacaoDeAjuste || isAguardandoNovaGeracao || isNovoTrack || isNovaTarefa || shouldUpgradeFromStream;
      const isMesmaMusicaJaArquivada = orderTemAudioNosso && !isRegeracao;

      const { appendAudioHistory } = await import('./audioHistory.js');
      const updatedHistory = appendAudioHistory(orderData, tracks, taskId, 'suno');

      const updates = {
        audioUrl: isMesmaMusicaJaArquivada ? orderData.audioUrl : primaryAudio,
        audioFiles: isMesmaMusicaJaArquivada ? orderData.audioFiles : audioFiles,
        audioIds: audioIds.length > 0 ? audioIds : (orderData.audioIds || []),
        audioHistory: updatedHistory,
        productionStatus: provisoria ? 'GERANDO_AUDIO' : 'AUDIO_GERADO',
        sunoTaskId: provisoria ? orderData.sunoTaskId : taskId,
        updatedAt: new Date().toISOString()
      };

      // Música que saiu da tarefa pedida com a voz do cliente: é a "versão cantada por você".
      const vozTask = orderData.vozGeracaoTaskId || orderData.extras?.vozGeracaoTaskId;
      if (vozTask && vozTask === taskId && primaryAudio) {
        updates.customVoiceAudioUrl = primaryAudio;
      }

      if (!isMesmaMusicaJaArquivada) {
        updates.audioArchivedAt = null;
        updates.audioArchiveFailedAt = null;
        updates.audioArchiving = false;
        updates.audioArchivedFromStream = false;
      }

      if (!orderData.coverUrl && tracks[0]?.imageUrl) {
        updates.coverUrl = tracks[0].imageUrl;
      }

      if (!orderData.lyrics && tracks[0]?.prompt) {
        updates.lyrics = tracks[0].prompt;
      }

      await updateOrder(orderId, updates, env);
      console.log(`Ordem ${orderId} atualizada com sucesso com ${audioFiles.length} áudios!`);

      // Se este pedido for uma 2ª geração, conclui o consumo no pedido pai agora que a música foi de fato gerada!
      const parentIdToUpdate = orderData.parentOrderId || orderData.extras?.parentOrderId || orderData.orderRef || orderData.extras?.orderRef;
      if (parentIdToUpdate && (orderData.isSecondGeneration || orderData.origem === 'segunda_geracao' || orderData.origem === 'segunda_musica' || orderData.paidSku === 'segunda_geracao_bonus')) {
        try {
          await updateOrder(parentIdToUpdate, {
            segundaGeracaoUsada: true,
            segundaGeracaoUsadaAt: new Date().toISOString(),
            secondGenerationOrderId: orderId,
            segundaGeracaoOrderId: orderId,
          }, env);
          console.log(`[db] 2ª geração concluída: pedido pai ${parentIdToUpdate} marcado como segundaGeracaoUsada.`);
        } catch (parentErr) {
          console.warn('[db] Falha ao marcar segundaGeracaoUsada no pedido pai:', parentErr?.message);
        }
      }

      // Arquiva as faixas DESTA tarefa (não "o que estiver no pedido agora"): com duas gerações
      // chegando juntas, ler o pedido no meio da outra copiava o áudio errado e carimbava na versão
      // nova — a "Versão 2" tocava a música da Versão 1 (07/12/2026). A troca do áudio do pedido
      // só acontece lá dentro se esta ainda for a tarefa vigente.
      let archiveResult = null;
      if (!isMesmaMusicaJaArquivada) {
        try {
          const { arquivarFaixasDaTarefa } = await import('./audioArchive.js');
          archiveResult = await arquivarFaixasDaTarefa({ orderId, taskId, files: audioFiles, env, forceOverwrite: shouldUpgradeFromStream });
        } catch (err) {
          console.warn('[db] Falha ao arquivar áudio na chegada:', err.message);
        }
      }

      const finalUpdates = { ...updates };
      if (archiveResult?.files?.length) {
        if (archiveResult.vigente) {
          finalUpdates.audioFiles = archiveResult.files;
          finalUpdates.audioUrl = archiveResult.files[0];
          if (archiveResult.arquivou) finalUpdates.audioArchivedAt = new Date().toISOString();
        }
        // Relê o histórico ATUAL e troca só as URLs da versão desta tarefa (não regrava uma foto
        // antiga do histórico por cima do que outra tarefa acabou de gravar).
        try {
          const atual = (await getOrder(orderId, env)) || {};
          const historico = Array.isArray(atual.audioHistory) ? atual.audioHistory : (updatedHistory || []);
          const trocar = (lista) => (Array.isArray(lista)
            ? lista.map((u, idx) => archiveResult.files[idx] || u)
            : lista);
          finalUpdates.audioHistory = historico.map((ver) => (ver.taskId === taskId
            ? {
              ...ver,
              audioUrl: archiveResult.files[0] || ver.audioUrl,
              audioFiles: trocar(ver.audioFiles),
              tracks: (ver.tracks || []).map((tr, idx) => ({
                ...tr,
                audioUrl: archiveResult.files[idx] || tr.audioUrl,
                audio_url: archiveResult.files[idx] || tr.audio_url,
              })),
            }
            : ver));
          await updateOrder(orderId, { audioHistory: finalUpdates.audioHistory }, env);
        } catch (err) {
          console.warn('[db] Falha ao atualizar o histórico com o áudio arquivado:', err.message);
        }
      }

      const jaTinhaAudio = Boolean(orderData.audioUrl || orderData.audioFiles?.length);
      if (!jaTinhaAudio) {
        const { addGeneration } = await import('./liveStats.js');
        await addGeneration();
        await updateOrder(orderId, { musicReadyAt: new Date().toISOString() }, env)
          .catch((e) => console.warn('[db] Falha ao gravar musicReadyAt:', e?.message));
      }

      // WhatsApp de "música pronta" (prévia) volta a sair NA HORA (decisão do Narciso em 27/11/2026,
      // desfazendo o adiamento de 24/11). Envio único pelas travas de notifyMusicReady; o cron de
      // src/lib/avisosAtrasados.js fica só como nova tentativa. Falha aqui não desfaz o áudio gravado.
      try {
        await notifyMusicReady(orderId, null, orderId, {}, env);
      } catch (notifyErr) {
        console.warn('[db] Falha ao avisar música pronta no WhatsApp:', notifyErr?.message);
      }
    }
  } catch (err) {
    console.error("Error updating task result:", err);
  }
};

/**
 * Envia o WhatsApp de "música pronta", com reserva de idempotência.
 */
export const notifyMusicReady = async (orderRefOrId, orderData, orderIdParam, opts = {}, env = {}) => {
  const force = Boolean(opts.force);
  const orderId = orderIdParam || (typeof orderRefOrId === 'string' ? orderRefOrId : orderRefOrId?.id);
  if (!orderId) return { sent: false, reason: 'no_order_id' };

  const currentOrder = orderData || await getOrder(orderId, env);
  if (!currentOrder?.customerPhone) return { sent: false, reason: 'no_phone' };
  if (!force && (currentOrder.whatsappSent || currentOrder.readyTemplateSent)) return { sent: false, reason: 'already_sent' };
  if (!force && !currentOrder.whatsappRequested && !currentOrder.customerPhone) return { sent: false, reason: 'not_requested' };

  let shouldSend = force;
  let freshData = null;
  const chaveEnvio = `envio_musica_pronta_${orderId}`;
  if (!force) {
    // Reserva atômica: webhook e polling chegando juntos não mandam duas mensagens.
    if (!(await reservarEnvioUnico(chaveEnvio, env))) return { sent: false, reason: 'already_sending' };
    try {
      freshData = await getOrder(orderId, env);
      if (freshData) {
        const isSendingStale = (freshData.whatsappSending || freshData.readyTemplateSending) &&
          freshData.whatsappSendingAt &&
          (Date.now() - new Date(freshData.whatsappSendingAt).getTime() > 120000);

        const isNotSent = !freshData.whatsappSent && !freshData.readyTemplateSent;
        const isNotSendingOrStale = (!freshData.whatsappSending && !freshData.readyTemplateSending) || isSendingStale;

        if (isNotSent && isNotSendingOrStale) {
          await updateOrder(orderId, {
            whatsappSending: true,
            readyTemplateSending: true,
            whatsappSendingAt: new Date().toISOString()
          }, env);
          shouldSend = true;
        }
      }
    } catch (txErr) {
      console.warn("Erro ao reservar o envio de WhatsApp:", txErr);
    }
  }

  if (!shouldSend) {
    if (!force) await liberarEnvioUnico(chaveEnvio, env);
    return { sent: false, reason: 'already_sending' };
  }

  const finalOrder = freshData || currentOrder;
  const deliveryUrl = resolveDeliveryUrl(orderId);
  const targetPhone = finalOrder.whatsappSenderPhone || finalOrder.customerPhone;

  const sendResult = await sendMusicReadyTemplate(targetPhone, {
    customerName: finalOrder.customerName,
    honoreeName: finalOrder.honoreeName,
    deliveryUrl,
    orderData: finalOrder,
  }, env);

  if (sendResult.ignored) {
    if (!force) await liberarEnvioUnico(chaveEnvio, env);
    await updateOrder(orderId, { whatsappSending: false, readyTemplateSending: false }, env).catch(() => {});
    console.log(`Mensagem do WhatsApp (música pronta) ignorada pela trava (${sendResult.ignored}) — pedido ${orderId}`);
    return { sent: false, reason: sendResult.ignored };
  }

  if (sendResult.success) {
    await updateOrder(orderId, {
      whatsappSent: true,
      readyTemplateSent: true,
      whatsappSentAt: new Date().toISOString(),
      readyTemplateSentAt: new Date().toISOString(),
      whatsappSending: false,
      readyTemplateSending: false,
    }, env).catch(e => console.warn("Erro ao atualizar whatsappSent:", e));
    if (!force) await confirmarEnvioUnico(chaveEnvio, env);
    console.log(`Mensagem do WhatsApp (música pronta) enviada com sucesso — pedido ${orderId}`);
    return { sent: true };
  }

  if (!force) await liberarEnvioUnico(chaveEnvio, env);
  await updateOrder(orderId, { whatsappSending: false, readyTemplateSending: false }, env).catch(e => console.warn(e));
  console.warn(`Falha ao enviar WhatsApp (música pronta) — pedido ${orderId}`);
  return { sent: false, reason: sendResult.error || 'send_failed' };
};
