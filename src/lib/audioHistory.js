import { extractAudioTracks } from './audioTracks.js';

/**
 * Normaliza e consolida o histórico de versões de áudio de um pedido.
 * Combina o histórico explícito salvo em order.audioHistory (ou order.extras.audioHistory)
 * com tarefas concluídas da tabela suno_tasks.
 *
 * @param {Object} order Objeto do pedido (com audioUrl, audioFiles, sunoTaskId, etc.)
 * @param {Array} sunoTasks Lista de tarefas do Supabase (suno_tasks)
 * @returns {Array} Lista de versões ordenadas da mais recente para a mais antiga
 */
export function buildOrderAudioHistory(order = {}, sunoTasks = []) {
  const historyMap = new Map();

  // 1. Carrega histórico já gravado no pedido (se houver)
  const existingHistory = Array.isArray(order?.audioHistory)
    ? order.audioHistory
    : (Array.isArray(order?.extras?.audioHistory) ? order.extras.audioHistory : []);

  for (const item of existingHistory) {
    if (!item) continue;
    const key = item.id || item.taskId || (Array.isArray(item.audioFiles) && item.audioFiles[0]) || item.audioUrl;
    if (key) {
      historyMap.set(String(key), {
        id: item.id || `hist_${item.version || Math.random()}`,
        version: item.version || 1,
        taskId: item.taskId || null,
        provider: item.provider || null,
        createdAt: item.createdAt || order.createdAt || new Date().toISOString(),
        audioUrl: item.audioUrl || (Array.isArray(item.audioFiles) ? item.audioFiles[0] : ''),
        audioFiles: Array.isArray(item.audioFiles) && item.audioFiles.length > 0
          ? item.audioFiles
          : (item.audioUrl ? [item.audioUrl] : []),
        lyrics: item.lyrics || '',
        sunoPrompt: item.sunoPrompt || item.tags || '',
        tags: item.tags || item.sunoPrompt || '',
        active: false,
        source: item.source || 'suno'
      });
    }
  }

  // 2. Mescla tarefas do suno_tasks deste pedido
  if (Array.isArray(sunoTasks)) {
    for (const task of sunoTasks) {
      if (!task || task.status !== 'COMPLETED' || !task.result) continue;
      const tracks = extractAudioTracks(task.result);
      if (!tracks || tracks.length === 0) continue;

      const validFiles = tracks.map(t => t.audio_url).filter(Boolean);
      if (validFiles.length === 0) continue;

      const key = task.id || validFiles[0];
      const existing = historyMap.get(String(key));

      if (!existing) {
        historyMap.set(String(key), {
          id: task.id || `task_${Math.random()}`,
          version: 1, // recalculado abaixo
          taskId: task.id,
          provider: task.provider || null,
          createdAt: task.created_at || new Date().toISOString(),
          audioUrl: validFiles[0],
          audioFiles: validFiles,
          lyrics: tracks[0]?.prompt || '',
          sunoPrompt: tracks[0]?.tags || '',
          tags: tracks[0]?.tags || '',
          active: false,
          source: 'suno_tasks'
        });
      } else {
        if (!existing.lyrics && tracks[0]?.prompt) existing.lyrics = tracks[0].prompt;
        if (!existing.tags && tracks[0]?.tags) existing.tags = tracks[0].tags;
        if (!existing.provider && task.provider) existing.provider = task.provider;
        if (!existing.taskId && task.id) existing.taskId = task.id;
      }
    }
  }

  // 3. O áudio atual do pedido precisa aparecer no histórico. Antes de inventar uma versão nova,
  // reconhece a cópia arquivada (`audios/<pedido>/<taskId ou id da faixa>-vN.mp3`) como a MESMA
  // versão da tarefa que a gerou: o arquivamento troca o áudio do pedido para a nossa URL e, quando
  // o histórico ficava com a URL antiga, aparecia uma "Versão 3" fantasma tocando a Versão 2
  // (pedido NS-MXDSWQXX-1443-2026, 07/12/2026).
  const currentAudioUrl = order?.audioFiles?.[0] || order?.audioUrl;
  if (currentAudioUrl) {
    let matchesCurrent = false;
    for (const item of historyMap.values()) {
      if (item.audioUrl === currentAudioUrl || (item.audioFiles && item.audioFiles.includes(currentAudioUrl))) {
        matchesCurrent = true;
        break;
      }
    }

    if (!matchesCurrent) {
      const segmento = segmentoDoArquivo(currentAudioUrl);
      const dono = segmento ? Array.from(historyMap.values()).find((item) => versaoGerouSegmento(item, segmento)) : null;
      if (dono) {
        // Mesma versão, agora com o endereço definitivo (o link da Kie expira).
        const atuais = Array.isArray(order.audioFiles) && order.audioFiles.length > 0 ? order.audioFiles : [currentAudioUrl];
        dono.audioUrl = currentAudioUrl;
        dono.audioFiles = atuais;
        matchesCurrent = true;
      }
    }

    if (!matchesCurrent) {
      // Só rotula com a tarefa do pedido quando é ela mesma que produziu esse áudio: durante uma
      // nova geração, sunoTaskId/sunoPrompt já são da música que ainda não chegou.
      const taskIdDoArquivo = segmento32(segmentoDoArquivo(currentAudioUrl));
      const taskIdDoPedido = (!order.gerandoNovaVersao && order.sunoTaskId
        && !Array.from(historyMap.values()).some((item) => item.taskId === order.sunoTaskId))
        ? order.sunoTaskId
        : null;
      const taskIdAtual = taskIdDoArquivo || taskIdDoPedido;
      const fallbackKey = taskIdAtual || `current_${currentAudioUrl}`;
      historyMap.set(String(fallbackKey), {
        id: fallbackKey,
        version: 1,
        taskId: taskIdAtual,
        provider: taskIdAtual && taskIdAtual === order.sunoTaskId ? (order.sunoProvider || null) : null,
        createdAt: order.audioArchivedAt || order.updatedAt || order.createdAt || new Date().toISOString(),
        audioUrl: currentAudioUrl,
        audioFiles: Array.isArray(order.audioFiles) && order.audioFiles.length > 0 ? order.audioFiles : [currentAudioUrl],
        lyrics: order.gerandoNovaVersao ? '' : (order.lyrics || ''),
        sunoPrompt: order.gerandoNovaVersao ? '' : (order.sunoPrompt || ''),
        tags: order.gerandoNovaVersao ? '' : (order.sunoPrompt || ''),
        active: true,
        source: 'order_current'
      });
    }
  }

  // Ordena por data de criação crescente para atribuir numeração sequencial estável
  const list = Array.from(historyMap.values()).sort((a, b) => {
    const da = new Date(a.createdAt || 0).getTime();
    const db = new Date(b.createdAt || 0).getTime();
    return da - db;
  });

  // Só UMA versão é a ativa: a que o cliente ouve. A última tarefa pedida só decide quando nenhum
  // áudio bate; antes ela contava junto e, depois de voltar para a versão 1, o painel mostrava a 1 e
  // a 2 como ativas (26/12/2026).
  const doMaisNovo = [...list].reverse();
  const ativa = currentAudioUrl
    ? doMaisNovo.find((item) => item.audioUrl === currentAudioUrl || (Array.isArray(item.audioFiles) && item.audioFiles.includes(currentAudioUrl)))
      || (!order.gerandoNovaVersao && order.sunoTaskId ? doMaisNovo.find((item) => item.taskId === order.sunoTaskId) : null)
    : null;
  list.forEach((item, index) => {
    item.version = index + 1;
    item.active = item === ativa;
  });

  // Se nenhuma foi marcada como ativa mas há itens e há áudio atual, a mais recente é ativa
  if (list.length > 0 && !list.some(item => item.active) && currentAudioUrl) {
    list[list.length - 1].active = true;
  }

  // Retorna em ordem decrescente (mais recente primeiro) para exibição na interface
  return list.sort((a, b) => b.version - a.version);
}

/** Pedaço que identifica a cópia arquivada: `audios/<pedido>/<segmento>-vN.mp3` → segmento. */
export function segmentoDoArquivo(url) {
  if (typeof url !== 'string') return null;
  const m = url.split('?')[0].match(/\/([A-Za-z0-9_-]+)-v\d+\.mp3$/);
  return m ? m[1] : null;
}

function segmento32(segmento) {
  return segmento && /^[a-f0-9]{32}$/i.test(segmento) ? segmento : null;
}

/** A versão gerou o arquivo com esse segmento? (taskId da tarefa ou id de uma das faixas). */
function versaoGerouSegmento(item, segmento) {
  if (!item || !segmento) return false;
  if (item.taskId && item.taskId === segmento) return true;
  const urls = [item.audioUrl, ...(Array.isArray(item.audioFiles) ? item.audioFiles : [])].filter(Boolean);
  return segmento.length >= 32 && urls.some((u) => String(u).includes(segmento));
}

/**
 * Adiciona uma nova versão de geração ao histórico de áudio do pedido.
 *
 * @param {Object} orderData Objeto atual do pedido
 * @param {Array} newTracks Faixas extraídas de extractAudioTracks
 * @param {string|null} taskId ID da tarefa Suno
 * @param {string|null} provider Provedor utilizado ('kie', 'unifically', 'suno_local')
 * @returns {Array} Histórico atualizado com a nova versão ativa
 */
export function appendAudioHistory(orderData = {}, newTracks = [], taskId = null, provider = null) {
  const currentHistory = buildOrderAudioHistory(orderData, []);
  const validFiles = (newTracks || []).map(t => t.audio_url).filter(Boolean);
  if (validFiles.length === 0) return currentHistory;

  // Mesmo áudio de uma versão já listada (callback repetido, webhook + polling) não vira versão nova.
  const repetida = currentHistory.find((h) => Array.isArray(h.audioFiles) && h.audioFiles.length > 0
    && validFiles.every((u) => h.audioFiles.includes(u)));
  if (repetida) {
    return currentHistory.map((h) => {
      if (h !== repetida) return { ...h, active: false };
      const corrigeRotulo = h.source === 'order_current' && taskId;
      return { ...h, active: true, ...(corrigeRotulo ? { id: taskId, taskId } : {}) };
    });
  }

  const newEntry = {
    id: taskId || `gen_${Date.now()}`,
    version: currentHistory.length + 1,
    taskId: taskId || null,
    provider: provider || orderData.sunoProvider || null,
    createdAt: new Date().toISOString(),
    audioUrl: validFiles[0],
    audioFiles: validFiles,
    lyrics: newTracks[0]?.prompt || orderData.lyrics || '',
    sunoPrompt: newTracks[0]?.tags || orderData.sunoPrompt || '',
    tags: newTracks[0]?.tags || orderData.sunoPrompt || '',
    active: true,
    source: 'generation'
  };

  const updated = [
    newEntry,
    ...currentHistory.filter(h => h.id !== newEntry.id && h.taskId !== taskId).map(h => ({ ...h, active: false }))
  ];

  return updated;
}
