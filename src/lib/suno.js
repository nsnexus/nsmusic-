// Chamada à Kie.ai para iniciar uma geração de música, mais a retentativa automática quando ela
// reporta falha definitiva. Extraído de api/suno/generate/route.js para ser reaproveitado em três
// pontos que precisam do mesmo comportamento: a rota que o cliente chama na hora de criar, o polling
// de status (retry em tempo real, enquanto o cliente ainda está na página) e a reconciliação por
// cron (retry para quem já fechou a aba) — ver docs/CODEBASE_MAP.md.
//
import { getOrder, updateOrder } from './supabaseDb.js';
import { saveTask, getTask } from './db.js';
import { buildSunoPayload } from './sunoPayload.js';
import { resolverSiteUrl } from './siteUrl.js';
import { readEnvValue } from './envValue.js';
import { buildVoiceSongPayload, generoValido } from './kieVoice.js';
import { PROVIDER_SALPX, chaveSalpx, enviarParaSalpx } from './salpx.js';
import { fetchKie } from './kieFetch.js';

export { PROVIDER_SALPX };

// Provedores de geração suportados: Unifically (primário), Kie.ai (fallback) e Suno Local (robô desktop).
export const PROVIDER_KIE = 'kie';
export const PROVIDER_UNIFICALLY = 'unifically';
export const PROVIDER_SUNO_LOCAL = 'suno_local';

// A Kie.ai sinaliza a maioria dos erros com HTTP 200 e um `code` no corpo (429/430 = limite de
// taxa, 455 = manutenção, 500 = erro interno deles) — só olhar response.status não pegava esses
// casos e o retry abaixo nunca rodava para o modo de falha mais comum da API.
const TRANSIENT_KIE_CODES = new Set([429, 430, 455, 500, 501, 503]);
export function isTransientKieFailure(status, code) {
  if (status >= 500 || status === 429) return true;
  return code != null && TRANSIENT_KIE_CODES.has(Number(code));
}

// Tentativas automáticas de RETRY depois que a Kie.ai já reportou falha definitiva para uma tarefa
// (não confundir com as 3 tentativas de rede dentro de requestSunoGeneration, que cobrem timeout e
// erro transitório de UMA chamada). Cap baixo de propósito: uma letra/estilo rejeitado por política
// de conteúdo falha de forma idêntica em toda tentativa — sem limite, ficaria retentando pra sempre
// e queimando crédito à toa. Esgotado o limite, o pedido fica para reprocessamento manual no painel.
const MAX_AUTO_RETRIES = 3;

// Fidelidade ao estilo pedido pelo cliente — ver comentário no corpo da chamada, requestSunoGeneration.
// Valores altos de estilo + baixos de estranheza favorecem o pedido do cliente sobre a "criatividade"
// da IA; ajuste aqui se o resultado ficar genérico/repetitivo demais pro gosto do estúdio.
const STYLE_WEIGHT = 0.75;
const WEIRDNESS_CONSTRAINT = 0.2;
// Pages encerra a requisição antes de completar a antiga combinação de 3 timeouts de 15 s.
// Duas tentativas de 10 s ainda cobrem uma oscilação transitória da Kie.ai e deixam margem para
// Firestore e serialização da resposta JSON voltarem ao cliente.
const MAX_KIE_ATTEMPTS = 2;
const KIE_REQUEST_TIMEOUT_MS = 10000;

// Reexportado de ./envValue.js — vários módulos já importavam daqui antes da extração.
export { readEnvValue };

// Grava no pedido que a geração falhou, para o admin ver o motivo e reprocessar em lote — sem isso
// o pedido só fica preso em EM_PRODUCAO/LETRA_CRIADA/GERANDO_AUDIO sem nenhum rastro do que aconteceu.
export async function recordSunoFailure(orderId, reason, env = {}) {
  if (!orderId) return;
  const nowIso = new Date().toISOString();
  try {
    const existing = await getOrder(orderId, env);
    const sunoErrorCount = (Number(existing?.sunoErrorCount) || 0) + 1;
    await updateOrder(orderId, {
      sunoError: reason,
      sunoErrorAt: nowIso,
      sunoErrorCount,
      updatedAt: nowIso
    }, env);
  } catch (err) {
    console.error('[suno] Erro ao registrar falha de geração no pedido:', err.message);
  }
}

/**
 * Determina o provedor principal de geração:
 * 1. Configuração dinâmica no banco (tabela config, editável no painel admin sem deploy)
 * 2. Variável de ambiente SUNO_PRIMARY_PROVIDER ('kie', 'unifically' ou 'suno_local')
 * 3. Default: 'unifically' se UNIFICALLY_API_KEY existir, senão 'kie'
 */
export async function resolvePrimaryProvider(env = {}) {
  try {
    const { lerConfigSite } = await import('./configSite.js');
    const cfg = await lerConfigSite(env);
    if ([PROVIDER_KIE, PROVIDER_UNIFICALLY, PROVIDER_SUNO_LOCAL, PROVIDER_SALPX].includes(cfg?.sunoPrimaryProvider)) {
      return cfg.sunoPrimaryProvider;
    }
  } catch (e) {
    // Falha silenciosa em ambientes sem tabela config / testes
  }

  const envPrimary = String(readEnvValue(env, 'SUNO_PRIMARY_PROVIDER') || '').toLowerCase().trim();
  if ([PROVIDER_KIE, PROVIDER_UNIFICALLY, PROVIDER_SUNO_LOCAL, PROVIDER_SALPX].includes(envPrimary)) {
    return envPrimary;
  }

  const unificallyKey = readEnvValue(env, 'UNIFICALLY_API_KEY');
  return unificallyKey ? PROVIDER_UNIFICALLY : PROVIDER_KIE;
}

/**
 * Inicia a geração da música. Respeita o provedor primário configurado (Suno Local, Unifically ou Kie.ai)
 * com failover automático transparente para o provedor secundário em caso de erro (ex: falta de créditos,
 * timeout, erro 4xx/5xx).
 *
 * @param {{orderId: string, prompt: string, tags: string, preferredProvider?: string}} params
 * @param {object} env
 * @returns {Promise<{ok: true, taskId: string, provider: string} | {ok: false, error: string, status: number}>}
 */
export async function requestSunoGeneration({ orderId, prompt, tags, preferredProvider = null, useCustomVoice = null }, env = {}) {
  const unificallyKey = readEnvValue(env, 'UNIFICALLY_API_KEY');
  const kieKey = readEnvValue(env, 'KIE_API_KEY');

  // Verifica se o pedido utiliza voz personalizada do cliente (clonagem de timbre)
  let isCustomVoiceOrder = false;
  if (orderId && useCustomVoice !== false) {
    try {
      const order = await getOrder(orderId, env);
      const isExplicitlyDisabled = order?.isCustomVoice === false || order?.extras?.isCustomVoice === false;
      const vId = order?.customVoiceId || order?.extras?.customVoiceId;
      if (!isExplicitlyDisabled && vId && (order?.isCustomVoice || order?.voiceType === 'minha_voz' || order?.extras?.isCustomVoice)) {
        isCustomVoiceOrder = true;
      }
    } catch (e) {}
  }

  // Na tela admin a marcação é explícita. Não gastar créditos com voz padrão caso a
  // solicitação de voz clonada tenha perdido o vínculo ou esteja bloqueada por um flag antigo.
  // Chamadas sem a opção explícita mantêm o comportamento anterior (autodetecção pelo pedido).
  if (useCustomVoice === true && orderId && !isCustomVoiceOrder) {
    return {
      ok: false,
      status: 409,
      error: 'A voz clonada foi selecionada, mas o pedido não tem um Voice ID ativo e habilitado. Nenhuma música foi enviada. Verifique o vínculo da voz no pedido.',
    };
  }

  // Voz clonada: confere na Kie (grátis) antes de gastar a geração. Voz expirada não gera nada e
  // ainda deixava o pedido travado (21/12/2026).
  if (isCustomVoiceOrder && kieKey) {
    try {
      const pedidoVoz = await getOrder(orderId, env);
      const vId = pedidoVoz?.customVoiceId || pedidoVoz?.extras?.customVoiceId;
      const { checarVozDisponivel } = await import('./kieVoiceApi.js');
      const estado = await checarVozDisponivel(String(vId), kieKey);
      if (estado.disponivel === false && estado.expirada) {
        return {
          ok: false,
          status: 409,
          vozExpirada: true,
          error: 'A voz clonada do cliente expirou na Kie. Mande o link de renovação para ele (ele só lê uma frase nova) ou desmarque "Usar voz clonada" para gerar com a voz padrão.',
        };
      }
    } catch (e) {
      console.warn('[suno] Não deu para conferir a voz antes de gerar:', e?.message);
    }
  }

  const primary = preferredProvider || await resolvePrimaryProvider(env);

  // Se o pedido requer voz clonada do cliente, desvia obrigatoriamente para a Kie.ai,
  // que é a única com suporte ao motor de persona/clonagem (nem Suno Local nem Unifically suportam).
  let effectivePrimary = isCustomVoiceOrder ? PROVIDER_KIE : primary;

  // Se o provedor for o robô local, verifica se ele já está ocupado gerando outra música.
  // Se estiver ocupado, desvia o novo pedido imediatamente para a Kie.ai para não formar fila.
  if (effectivePrimary === PROVIDER_SUNO_LOCAL) {
    try {
      const { getSupabaseEdge } = await import('./supabase-edge.js');
      const supabase = getSupabaseEdge(env);
      if (supabase) {
        // 1. Verifica pedidos ativos no robô nos últimos 4 minutos
        const { data: ocupados } = await supabase
          .from('orders')
          .select('id, suno_requested_at, extras')
          .eq('suno_provider', PROVIDER_SUNO_LOCAL)
          .eq('production_status', 'GERANDO_AUDIO')
          .neq('id', orderId || '')
          .limit(1);

        if (ocupados && ocupados.length > 0) {
          const outro = ocupados[0];
          const inicio = outro.suno_requested_at || outro.extras?.robo_iniciado_em;
          const decorridoMs = inicio ? Date.now() - new Date(inicio).getTime() : 0;
          if (!inicio || decorridoMs < 240000) {
            console.log(`[suno] ⚡ Robô local ocupado gerando pedido #${outro.id.substring(0, 8)}. Desviando novo pedido #${orderId ? orderId.substring(0, 8) : ''} imediatamente para Kie.ai.`);
            effectivePrimary = PROVIDER_KIE;
          }
        }

        // 2. Verifica se o heartbeat do robô está marcado como 'busy'
        if (effectivePrimary === PROVIDER_SUNO_LOCAL) {
          const { data: hb } = await supabase
            .from('config')
            .select('valor')
            .eq('chave', 'suno_worker_heartbeat')
            .maybeSingle();

          if (hb?.valor?.status === 'busy') {
            const lastSeen = hb.valor.last_seen;
            const diffMs = lastSeen ? Date.now() - new Date(lastSeen).getTime() : 0;
            if (diffMs < 180000) {
              console.log(`[suno] ⚡ Heartbeat do robô local acusa 'busy'. Desviando pedido #${orderId ? orderId.substring(0, 8) : ''} para Kie.ai.`);
              effectivePrimary = PROVIDER_KIE;
            }
          }
        }
      }
    } catch (checkBusyErr) {
      console.warn('[suno] Falha ao verificar disponibilidade do robô local:', checkBusyErr.message);
    }
  }

  // Reservas em FILA: Kie → Salpx (mais barata) → Unifically, sem repetir o principal. Antes havia uma
  // só: com chave da Salpx, a Unifically nunca era tentada, e em 26/12/2026 a Kie e a Salpx pararam
  // com US$ 16 de saldo na Unifically (1.005 pedidos sem música).
  const salpxKey = chaveSalpx(env);
  const temChave = { [PROVIDER_KIE]: Boolean(kieKey), [PROVIDER_SALPX]: Boolean(salpxKey), [PROVIDER_UNIFICALLY]: Boolean(unificallyKey) };
  // Voz clonada não pode sofrer failover para um provedor que não suporta Voice Persona.
  const reservas = isCustomVoiceOrder ? [] : [PROVIDER_KIE, PROVIDER_SALPX, PROVIDER_UNIFICALLY]
    .filter((prov) => prov !== effectivePrimary && temChave[prov]);

  const tentarProvedor = async (prov) => {
    if (prov === PROVIDER_SUNO_LOCAL) {
      return gerarPeloWorkerLocal({ orderId, prompt, tags }, env);
    }
    if (prov === PROVIDER_UNIFICALLY) {
      if (!unificallyKey) {
        return { ok: false, error: 'Configuração ausente: UNIFICALLY_API_KEY não definida no servidor.', status: 500 };
      }
      return gerarPelaUnifically({ orderId, prompt, tags }, env);
    }
    if (prov === PROVIDER_SALPX) {
      return gerarPelaSalpx({ orderId, prompt, tags }, env);
    }
    if (prov === PROVIDER_KIE) {
      if (!kieKey) {
        return { ok: false, error: 'Configuração ausente: KIE_API_KEY não definida no servidor.', status: 500 };
      }
      return gerarPelaKie({ orderId, prompt, tags, useCustomVoice }, env);
    }
    return { ok: false, error: `Provedor desconhecido: ${prov}`, status: 400 };
  };

  // 1. Tenta o provedor principal (ou o explicitamente requisitado)
  const resultPrimario = await tentarProvedor(effectivePrimary);
  if (resultPrimario.ok) {
    // Marca qual tarefa sai com a voz do cliente: só a música DESSA tarefa conta como "cantada por
    // você" na página do cliente (db.js:updateTaskResult grava customVoiceAudioUrl).
    if (isCustomVoiceOrder && orderId && resultPrimario.taskId) {
      await updateOrder(orderId, { vozGeracaoTaskId: resultPrimario.taskId }, env).catch(() => {});
    }
    return resultPrimario;
  }

  // Se não houver fallback configurado, encerra com o resultado primário
  if (!reservas.length) {
    return resultPrimario;
  }

  // Se o provedor principal falhou (ex: 402 sem crédito, erro de autenticação, timeout, 5xx):
  // O motivo real de cada um (ex.: kie_429 = sem crédito) precisa sobreviver ao failover: antes
  // ficava só "kie_failover_to_salpx_502" (502 é o nosso embrulho) e o painel não dizia nada útil
  // quando as duas falharam (08/12/2026).
  let motivos = resultPrimario.motivo || `${effectivePrimary}_${resultPrimario.status || 'unknown'}`;
  for (const reserva of reservas) {
    console.warn(`[suno] ${motivos} — tentando a reserva ${reserva}...`);
    await recordSunoFailure(orderId, `${motivos} → tentando ${reserva}`, env);
    const resultado = await tentarProvedor(reserva);
    if (resultado.ok) return resultado;
    console.error(`[suno] Reserva (${reserva}) também falhou:`, resultado.error);
    motivos = motivoDasDuasFalhas(motivos, reserva, resultado);
  }
  await recordSunoFailure(orderId, motivos, env);
  return resultPrimario;
}

// Modelos de música que a Unifically lista com preço (docs: chirp-v4, auk = v4.5, bluejay = v4.5+,
// crow = v5.0, fenix = v5.5). O antigo padrão "chirp-hawk" saiu da lista e a Unifically passou a
// responder "Pricing service error" (08/12/2026, com a Kie fora do ar). Fora da lista → crow.
const MODELOS_UNIFICALLY = new Set(['chirp-v4', 'chirp-auk', 'chirp-bluejay', 'chirp-crow', 'chirp-fenix']);
const MODELO_ATUAL_UNIFICALLY = 'chirp-hawk';
export function modeloUnifically(configurado) {
  const m = String(configurado || '').trim().toLowerCase();
  return MODELOS_UNIFICALLY.has(m) ? m : 'chirp-crow';
}

/** Pedido gerando música — inclusive a regeração que a leitura mostra como AUDIO_GERADO. */
export function estaGerandoMusica(pedido) {
  return pedido?.productionStatus === 'GERANDO_AUDIO' || Boolean(pedido?.gerandoNovaVersao);
}

/**
 * Desistiu de uma NOVA versão (ajuste, regeração) de um pedido que já tem música: volta o pedido
 * para AUDIO_GERADO com a versão que já existia. Sem isso o painel e a página do cliente ficavam
 * em "Nova versão sendo gerada" para sempre (09/12/2026). Pedido sem música não muda.
 */
export async function encerrarRegeracaoSemSucesso(orderId, env = {}) {
  if (!orderId) return false;
  try {
    const pedido = await getOrder(orderId, env);
    if (!pedido?.gerandoNovaVersao) return false;
    await updateOrder(orderId, { productionStatus: 'AUDIO_GERADO', sunoRetryReserved: false, updatedAt: new Date().toISOString() }, env);
    return true;
  } catch (err) {
    console.warn('[suno] Falha ao encerrar regeração sem sucesso:', err?.message);
    return false;
  }
}

/** Texto do painel quando principal e reserva falham: os dois motivos, curto (só o admin vê). */
export function motivoDasDuasFalhas(motivoPrincipal, reserva, resultadoReserva) {
  const detalhe = String(resultadoReserva?.error || '').replace(/\s+/g, ' ').slice(0, 120);
  return `${motivoPrincipal} | ${reserva}_${resultadoReserva?.status || 'unknown'}${detalhe ? `: ${detalhe}` : ''}`;
}

/**
 * Tarefas que deixam de valer quando uma nova geração começa: se o pedido ainda estava gerando
 * outra (ex.: cliente gerou em sertanejo e, antes de terminar, pediu funk pelo chat), a antiga fica
 * marcada como substituída. Quando o resultado dela chegar, vai só para o histórico e NUNCA troca a
 * música do pedido (db.js:updateTaskResult). Caso real 07/12/2026: as duas terminaram no mesmo
 * minuto e a "Versão 2" (funk) ficou ativa tocando o sertanejo da versão anterior.
 */
export function tarefasSubstituidasAoIniciar(pedido, novaTaskId) {
  const anteriores = Array.isArray(pedido?.tarefasSubstituidas) ? pedido.tarefasSubstituidas : [];
  const gerando = pedido?.productionStatus === 'GERANDO_AUDIO' || Boolean(pedido?.gerandoNovaVersao);
  // A tarefa anterior que já entregou música (está no histórico) não é "substituída": ela terminou.
  // O painel marca GERANDO_AUDIO antes de chamar a geração, então o status sozinho não basta.
  const jaEntregou = Array.isArray(pedido?.audioHistory)
    && pedido.audioHistory.some((h) => h?.taskId && h.taskId === pedido?.sunoTaskId);
  const emAndamento = gerando && pedido?.sunoTaskId && pedido.sunoTaskId !== novaTaskId && !jaEntregou;
  if (!emAndamento) return null;
  return [...new Set([...anteriores, pedido.sunoTaskId])].slice(-10);
}

/**
 * Grava o vínculo tarefa->pedido das duas pontas (suno_tasks e orders) — o resto do sistema
 * (webhook, polling, reconciliação, arquivamento) lê sempre daqui, nunca do provedor.
 */
async function persistirGeracao({ orderId, taskId, provider, kieJobsApi = false }, env = {}) {
  const salvo = await saveTask(taskId, 'PROCESSING', kieJobsApi ? { kieTaskApi: 'jobs' } : null, orderId, { provider }, env);
  if (!salvo) {
    await recordSunoFailure(orderId, 'save_task_failed', env);
    return { ok: false, error: 'A geração foi iniciada, mas houve uma falha ao registrar o pedido. A equipe será notificada.', status: 502 };
  }

  if (orderId) {
    const nowIso = new Date().toISOString();
    try {
      const existing = await getOrder(orderId, env);
      const sunoGenerationCount = (Number(existing?.sunoGenerationCount) || 0) + 1;
      const substituidas = tarefasSubstituidasAoIniciar(existing, taskId);
      await updateOrder(orderId, {
        ...(substituidas ? { tarefasSubstituidas: substituidas } : {}),
        productionStatus: 'GERANDO_AUDIO',
        sunoRequestedAt: nowIso,
        sunoError: null,
        // Geração nova começa com o orçamento de retentativas cheio. Antes o contador nunca zerava:
        // depois de 3 falhas na vida do pedido, toda geração pedida pelo painel morria sem tentar de
        // novo (19/12/2026). A retentativa automática regrava o contador logo depois (ver abaixo).
        sunoAutoRetryCount: 0,
        sunoTaskId: taskId,
        sunoProvider: provider,
        sunoGenerationCount,
        updatedAt: nowIso,
      }, env);
    } catch (err) {
      console.error('[suno] Erro ao atualizar status do pedido para GERANDO_AUDIO:', err.message);
      await recordSunoFailure(orderId, 'order_update_failed', env);
      return { ok: false, error: 'A geração foi iniciada, mas houve uma falha ao registrar o pedido. A equipe será notificada.', status: 502 };
    }
  }

  return { ok: true };
}

async function gerarPelaSalpx({ orderId, prompt, tags }, env = {}) {
  let title = 'NS Music';
  try {
    const pedido = orderId ? await getOrder(orderId, env) : null;
    if (pedido?.honoreeName) title = `Para ${pedido.honoreeName}`;
  } catch (e) {
    // Título é só cosmético.
  }
  const r = await enviarParaSalpx({ prompt, tags, title }, env);
  if (!r.ok) {
    console.warn('[suno] Salpx falhou:', r.status, r.error);
    return r;
  }
  const persistido = await persistirGeracao({ orderId, taskId: r.taskId, provider: PROVIDER_SALPX }, env);
  if (!persistido.ok) return persistido;
  return { ok: true, taskId: r.taskId, provider: PROVIDER_SALPX };
}

async function gerarPeloWorkerLocal({ orderId, prompt, tags }, env = {}) {
  const taskId = `suno_local_${orderId || Date.now()}`;
  const pers = await persistirGeracao({ orderId, taskId, provider: PROVIDER_SUNO_LOCAL }, env);
  if (!pers.ok) return pers;

  if (orderId) {
    try {
      await updateOrder(orderId, {
        sunoProvider: PROVIDER_SUNO_LOCAL,
        status_robo: 'PENDENTE',
        sunoError: null,
      }, env);
    } catch (e) {}
  }

  return { ok: true, taskId, provider: PROVIDER_SUNO_LOCAL };
}

async function gerarPelaUnifically({ orderId, prompt, tags }, env) {
  const apiKey = readEnvValue(env, 'UNIFICALLY_API_KEY');
  if (!apiKey) {
    return { ok: false, error: 'Configuração ausente: UNIFICALLY_API_KEY não definida no servidor.', status: 500 };
  }

  const baseUrl = resolverSiteUrl(readEnvValue(env, 'NEXT_PUBLIC_SITE_URL'));
  const callbackUrl = `${baseUrl}/api/suno/webhook?provider=unifically`;
  let modelVersion = modeloUnifically(readEnvValue(env, 'UNIFICALLY_SUNO_MODEL'));

  let response, data;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      response = await fetch('https://api.unifically.com/v1/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: 'suno-ai/music',
          callback_url: callbackUrl,
          input: {
            mv: modelVersion,
            custom: true,
            prompt: prompt,
            tags: tags,
            title: `Pedido ${orderId ? orderId.substring(0, 8) : 'Novo'}`.substring(0, 80),
            make_instrumental: false
          }
        }),
        signal: AbortSignal.timeout(10000)
      });

      data = await response.json().catch(() => ({}));
      if (response.ok && (data.code === 200 || data.success === true || data.data?.task_id || data.data?.taskId)) {
        break;
      }

      console.warn(`[suno] Tentativa ${attempt}/2 Unifically falhou:`, response.status, data);
      if ([400, 422, 540].includes(response.status) && modelVersion !== MODELO_ATUAL_UNIFICALLY) {
        // A Suno aposentou os modelos antigos e a Unifically os redireciona para o chirp-hawk. Se um
        // dia parar de redirecionar, a segunda tentativa já vai com o atual.
        modelVersion = MODELO_ATUAL_UNIFICALLY;
      } else if (response.status < 500 && response.status !== 429) {
        // Erro não transitório (401 chave, 402 sem saldo, 403 chave bloqueada ou limite de gasto)
        break;
      }
    } catch (fetchErr) {
      console.warn(`[suno] Falha de rede ao chamar Unifically (tentativa ${attempt}/2):`, fetchErr.message);
      response = null;
      data = { msg: fetchErr.message };
    }
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }

  const taskId = data?.data?.task_id || data?.data?.taskId || data?.task_id || data?.taskId || data?.id;
  if (!response?.ok || !taskId) {
    const errorMsg = data?.data?.message || data?.error_message || data?.message || data?.msg || `HTTP ${response?.status || 'network'}`;
    console.error('[suno] Erro no retorno da Unifically:', response?.status, errorMsg);
    return { ok: false, error: errorMsg, status: response?.status || 502 };
  }

  const persistido = await persistirGeracao({ orderId, taskId, provider: PROVIDER_UNIFICALLY }, env);
  if (!persistido.ok) return persistido;

  return { ok: true, taskId, provider: PROVIDER_UNIFICALLY };
}

async function gerarPelaKie({ orderId, prompt, tags, useCustomVoice = true }, env) {
  const apiKey = readEnvValue(env, 'KIE_API_KEY');
  if (!apiKey) {
    console.error('[suno] Variável de ambiente KIE_API_KEY não configurada.');
    return { ok: false, error: 'Configuração ausente: KIE_API_KEY não definida no servidor.', status: 500 };
  }

  // Garante a URL do webhook no domínio oficial de produção (ver src/lib/siteUrl.js).
  const baseUrl = resolverSiteUrl(readEnvValue(env, 'NEXT_PUBLIC_SITE_URL'));

  // Segredo compartilhado no callback: /api/suno/webhook confere este valor antes de processar
  // (ver A-03 no AUDIT_REPORT.md — o webhook não tinha nenhuma autenticação).
  const webhookSecret = readEnvValue(env, 'KIE_WEBHOOK_SECRET');
  const callbackUrl = webhookSecret
    ? `${baseUrl}/api/suno/webhook?secret=${encodeURIComponent(webhookSecret)}`
    : `${baseUrl}/api/suno/webhook`;

  // Somente pedidos com Voice ID válido e clonagem ativa usam o endpoint novo da Kie.
  // Os outros pedidos conservam integralmente o payload e a API de geração tradicionais.
  let customVoicePayload = null;
  if (orderId && useCustomVoice !== false) {
    try {
      const order = await getOrder(orderId, env);
      const vId = order?.customVoiceId || order?.extras?.customVoiceId;
      const explicitlyDisabled = order?.isCustomVoice === false || order?.extras?.isCustomVoice === false;
      if (!explicitlyDisabled && vId && (order?.isCustomVoice || order?.voiceType === 'minha_voz' || order?.extras?.isCustomVoice)) {
        const { lerFidelidadeVoz } = await import('./vozFidelidade.js');
        const fid = await lerFidelidadeVoz(env);
        const { generoDaVozSalva } = await import('./customerVoices.js');
        const generoVoz = generoValido(order.generoVoz || order.extras?.generoVoz)
          || await generoDaVozSalva(order.customerPhone, vId, env);
        customVoicePayload = buildVoiceSongPayload({
          voiceId: vId,
          generoVoz,
          prompt,
          style: tags,
          title: `Pedido ${orderId.substring(0, 8)}`,
        }, callbackUrl, fid);
      }
    } catch (e) {
      console.warn('[suno] Não foi possível preparar geração com voz personalizada:', e.message);
      return { ok: false, error: 'Não foi possível preparar a voz clonada. Tente novamente.', status: 503 };
    }
  }

  // Uma tentativa extra para erros transitórios (timeout, falha de rede, 5xx). Erros
  // definitivos (4xx, ex: payload ou chave inválida) não são reexecutados. Cada tentativa cria
  // seu PRÓPRIO AbortSignal.timeout — reaproveitar o mesmo sinal entre tentativas faria as
  // tentativas seguintes abortarem na hora, já que o relógio do sinal conta a partir da criação.
  let response, data;
  for (let attempt = 1; attempt <= MAX_KIE_ATTEMPTS; attempt++) {
    try {
      response = await fetchKie(
        customVoicePayload ? 'https://api.kie.ai/api/v1/jobs/createTask' : 'https://api.kie.ai/api/v1/generate',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          },
          body: JSON.stringify(customVoicePayload || {
            prompt: prompt,
            customMode: true,
            instrumental: false,
            model: readEnvValue(env, 'SUNO_MODEL') || 'V6',
            style: tags,
            title: `Pedido ${orderId ? orderId.substring(0, 8) : 'Novo'}`.substring(0, 80),
            callBackUrl: callbackUrl,
            styleWeight: STYLE_WEIGHT,
            weirdnessConstraint: WEIRDNESS_CONSTRAINT,
          }),
          signal: AbortSignal.timeout(KIE_REQUEST_TIMEOUT_MS)
        }
      );

      data = await response.json().catch(() => ({}));

      if (response.ok && (!data.code || data.code === 200)) break;

      if (!isTransientKieFailure(response.status, data.code)) break;
      console.warn(`[suno] Erro transitório da Kie.ai (tentativa ${attempt}/${MAX_KIE_ATTEMPTS}):`, response.status, data.code);
    } catch (fetchErr) {
      console.warn(`[suno] Falha de rede ao chamar Kie.ai (tentativa ${attempt}/${MAX_KIE_ATTEMPTS}):`, fetchErr.message);
      response = null;
      data = { msg: fetchErr.message };
    }
    if (attempt < MAX_KIE_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }

  // Mensagem ao cliente nunca ecoa o texto bruto do provedor externo (ver .claude/rules/security.md)
  // — o motivo detalhado fica só no log do servidor e no campo sunoError do pedido, para o admin.
  if (!response || !response.ok || (data.code && data.code !== 200)) {
    console.error('[suno] Erro no retorno da Kie.ai:', response?.status, data?.code, data?.msg || data?.message);
    const motivo = `kie_${data?.code || response?.status || 'network'}`;
    await recordSunoFailure(orderId, motivo);
    return { ok: false, error: 'Não foi possível iniciar a geração da música agora. Tente novamente em instantes.', status: 502, motivo };
  }

  const taskId = data?.data?.taskId || data?.data?.task_id || data?.taskId || data?.task_id || data?.id;
  if (!taskId) {
    console.error('[suno] Kie.ai não retornou um taskId válido:', data);
    await recordSunoFailure(orderId, 'kie_no_taskid');
    return { ok: false, error: 'A geração da música não pôde ser confirmada. Tente novamente em instantes.', status: 502, motivo: 'kie_no_taskid' };
  }

  // sunoTaskId guardado aqui também permite a separação vocal do add-on de playback: a Kie.ai
  // identifica a faixa por taskId+audioId da geração original (ver src/lib/playback.js).
  // sunoGenerationCount conta cada chamada que o provedor de fato aceitou (e portanto cobrou),
  // para o painel admin estimar gasto; increment() sobrevive a retentativas concorrentes.
  const persistido = await persistirGeracao({ orderId, taskId, provider: PROVIDER_KIE, kieJobsApi: Boolean(customVoicePayload) }, env);
  if (!persistido.ok) return persistido;

  return { ok: true, taskId, provider: PROVIDER_KIE };
}

// Ajuste de letra "mantendo a batida" (pedido do dono, 30/11/2026): a Kie regrava a música a partir
// do áudio que o cliente já tem (Upload and Cover), com a letra nova. Mantém melodia e arranjo bem
// mais próximos do que uma geração do zero. Mesmo callback/consulta da geração normal (Kie).
// Se a Kie recusar (áudio longo demais, URL inacessível…), devolve ok:false e quem chamou cai na
// geração normal.
const COVER_AUDIO_WEIGHT = 0.8;
export async function requestSunoCover({ orderId, prompt, tags, uploadUrl }, env = {}) {
  const apiKey = readEnvValue(env, 'KIE_API_KEY');
  if (!apiKey) return { ok: false, error: 'Configuração ausente: KIE_API_KEY não definida no servidor.', status: 500 };
  if (!orderId || !prompt || !/^https:\/\//i.test(String(uploadUrl || ''))) return { ok: false, error: 'dados_invalidos', status: 400 };

  const baseUrl = resolverSiteUrl(readEnvValue(env, 'NEXT_PUBLIC_SITE_URL'));
  const webhookSecret = readEnvValue(env, 'KIE_WEBHOOK_SECRET');
  const callbackUrl = webhookSecret
    ? `${baseUrl}/api/suno/webhook?secret=${encodeURIComponent(webhookSecret)}`
    : `${baseUrl}/api/suno/webhook`;

  let response, data;
  try {
    response = await fetchKie('https://api.kie.ai/api/v1/generate/upload-cover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        uploadUrl,
        prompt,
        customMode: true,
        instrumental: false,
        model: readEnvValue(env, 'SUNO_MODEL') || 'V6',
        style: String(tags || '').slice(0, 1000),
        title: `Pedido ${orderId.substring(0, 8)}`.substring(0, 80),
        callBackUrl: callbackUrl,
        styleWeight: STYLE_WEIGHT,
        weirdnessConstraint: WEIRDNESS_CONSTRAINT,
        audioWeight: COVER_AUDIO_WEIGHT,
      }),
      signal: AbortSignal.timeout(KIE_REQUEST_TIMEOUT_MS),
    });
    data = await response.json().catch(() => ({}));
  } catch (err) {
    console.warn('[suno] Falha de rede no cover da Kie.ai:', err.message);
    return { ok: false, error: 'cover_indisponivel', status: 502 };
  }
  if (!response.ok || (data.code && data.code !== 200)) {
    console.warn('[suno] Kie.ai recusou o cover:', response.status, data?.code);
    return { ok: false, error: 'cover_recusado', status: 502 };
  }
  const taskId = data?.data?.taskId || data?.data?.task_id || data?.taskId || data?.task_id;
  if (!taskId) return { ok: false, error: 'cover_sem_taskid', status: 502 };

  const persistido = await persistirGeracao({ orderId, taskId, provider: PROVIDER_KIE }, env);
  if (!persistido.ok) return persistido;
  return { ok: true, taskId, provider: PROVIDER_KIE, cover: true };
}

// Segue a cadeia de retentativas automáticas até a tarefa mais recente. Uma tarefa que falhou e foi
// automaticamente reenviada (ver maybeAutoRetrySunoFailure) grava o novo taskId em
// suno_tasks/{taskId}.retryTaskId — isso permite que quem já estava consultando o taskId ANTIGO
// (o navegador do cliente, fazendo polling; ou suno_tasks encontrado via orderId pela reconciliação)
// acabe olhando para o resultado certo sem precisar saber que uma nova tarefa foi criada.
//
// Limitado a poucos saltos: o cap de MAX_AUTO_RETRIES já impede cadeias longas de acontecer de
// verdade; o limite aqui é só para nunca entrar em loop se algum bug de auto-referência escapar.
/**
 * Motivo que a Kie devolveu numa tarefa que falhou ("errorMessage" / "msg"), limpo para guardar no
 * pedido e o painel mostrar. Sem ele o painel só via "GENERATE_AUDIO_FAILED" (19/12/2026).
 */
export function motivoDaKie(kieData) {
  const bruto = kieData?.data?.errorMessage || kieData?.data?.response?.errorMessage || kieData?.errorMessage
    || (kieData?.code && kieData.code !== 200 ? kieData?.msg : '') || '';
  return String(bruto).replace(/[\r\n|→]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
}

/**
 * A retentativa não aconteceu porque OUTRA chamada já cuidou da falha (o polling do painel e o
 * agendador olham a mesma tarefa ao mesmo tempo). Nesses casos não se grava falha: a outra chamada
 * já gravou o motivo de verdade, e regravar apagava esse motivo com um genérico ("ja_resolvido").
 */
export function falhaJaTratadaPorOutraVia(motivoDaRetentativa) {
  return motivoDaRetentativa === 'ja_resolvido' || motivoDaRetentativa === 'reservado_por_outra_chamada';
}

export async function resolveLatestTaskId(taskId, env = {}) {
  let current = taskId;
  for (let hop = 0; hop < MAX_AUTO_RETRIES + 1; hop++) {
    const task = await getTask(current, env);
    if (task?.retryTaskId) {
      current = task.retryTaskId;
    } else {
      break;
    }
  }
  return current;
}

/**
 * Reage a uma falha definitiva ou timeout reportado por um provedor (Kie.ai ou Unifically) para `taskId`,
 * retentando automaticamente com o provedor secundário (fallback) quando ainda há orçamento de tentativas.
 *
 * Idempotente por reserva sequencial (getDoc + updateDoc, o mesmo padrão usado em
 * src/lib/payments.js): evita que polling do cliente e cron de reconciliação disparem duas
 * retentativas para a mesma falha ao colidir na mesma janela de tempo.
 *
 * @param {{taskId: string, orderId: string, env: object, reason: string, preferredProvider?: string}} params
 * @returns {Promise<{retried: true, newTaskId: string} | {retried: false, reason: string}>}
 */
export async function maybeAutoRetrySunoFailure({ taskId, orderId, env = {}, reason, preferredProvider = null }) {
  if (!orderId) return { retried: false, reason: 'sem_order_id' };

  let orderData;
  try {
    orderData = await getOrder(orderId, env);
    if (!orderData) return { retried: false, reason: 'pedido_nao_encontrado' };
  } catch (err) {
    console.warn('[suno] Falha ao ler pedido para decidir retentativa:', err.message);
    return { retried: false, reason: 'falha_leitura_pedido' };
  }

  // Já convergiu por outra via (webhook chegou, ou outra chamada já resolveu) — nada a fazer.
  // A leitura mostra AUDIO_GERADO durante uma regeração de pedido que já tem música
  // (gerandoNovaVersao): sem olhar isso, ajuste/nova versão travada nunca era retentada nem
  // encerrada e ficava "sendo gerada" para sempre (09/12/2026).
  if (!estaGerandoMusica(orderData)) {
    return { retried: false, reason: 'ja_resolvido' };
  }

  // Voz clonada expirada na Kie: tentar de novo (na Kie ou em outro provedor) não adianta. Encerra
  // já, para o pedido não ficar "Nova versão sendo gerada" para sempre (21/12/2026).
  if (/voice has expired|voz.*expir/i.test(String(reason || ''))) {
    await recordSunoFailure(orderId, `voz_expirada: ${String(reason).slice(0, 160)}`, env);
    await encerrarRegeracaoSemSucesso(orderId, env);
    return { retried: false, reason: 'voz_expirada' };
  }

  const retriesUsados = Number(orderData.sunoAutoRetryCount) || 0;
  if (retriesUsados >= MAX_AUTO_RETRIES) {
    await recordSunoFailure(orderId, `falhou_${reason}_limite_retry_esgotado`, env);
    await encerrarRegeracaoSemSucesso(orderId, env);
    return { retried: false, reason: 'limite_esgotado' };
  }

  // Reserva sequencial: evita que polling do cliente e cron de reconciliação disparem duas
  // retentativas para a mesma falha ao colidir na mesma janela de tempo.
  try {
    const freshData = await getOrder(orderId, env);
    if (!freshData || freshData.sunoRetryReserved || !estaGerandoMusica(freshData)) {
      return { retried: false, reason: 'reservado_por_outra_chamada' };
    }
    await updateOrder(orderId, { sunoRetryReserved: true, updatedAt: new Date().toISOString() }, env);
  } catch (err) {
    console.warn('[suno] Falha ao reservar retentativa automática:', err.message);
    return { retried: false, reason: 'falha_reserva' };
  }

  const payload = buildSunoPayload(orderData);
  if (!payload.prompt?.trim() || !payload.tags?.trim()) {
    await updateOrder(orderId, { sunoRetryReserved: false, updatedAt: new Date().toISOString() }, env).catch(() => {});
    await recordSunoFailure(orderId, `falhou_${reason}_sem_dados_para_retry`, env);
    await encerrarRegeracaoSemSucesso(orderId, env);
    return { retried: false, reason: 'payload_incompleto' };
  }

  // Determina o provedor de destino da retentativa:
  // Se a falha foi na Unifically, vai para Kie.ai; se foi na Kie.ai e há Unifically configurada, tenta Unifically.
  const retryIsClonedVoice = Boolean(
    (orderData.customVoiceId || orderData.extras?.customVoiceId)
    && orderData.isCustomVoice !== false
    && orderData.extras?.isCustomVoice !== false
    && (orderData.isCustomVoice || orderData.voiceType === 'minha_voz' || orderData.extras?.isCustomVoice)
  );
  // A retentativa de voz clonada deve permanecer na Kie.ai, não cair na Unifically.
  let targetProvider = retryIsClonedVoice ? PROVIDER_KIE : preferredProvider;
  if (!targetProvider) {
    try {
      const failedTask = await getTask(taskId, env);
      if (failedTask?.provider === PROVIDER_UNIFICALLY || failedTask?.provider === PROVIDER_SALPX) {
        targetProvider = PROVIDER_KIE;
      } else if (failedTask?.provider === PROVIDER_KIE) {
        const unifKey = readEnvValue(env, 'UNIFICALLY_API_KEY');
        targetProvider = chaveSalpx(env) ? PROVIDER_SALPX : (unifKey ? PROVIDER_UNIFICALLY : PROVIDER_KIE);
      }
    } catch (e) {
      // Fallback para inspeção da string do motivo
    }
  }

  if (!targetProvider) {
    const reasonLower = String(reason || '').toLowerCase();
    if (reasonLower.includes('unifically') || reasonLower.includes('salpx') || reasonLower.includes('upstream error')) {
      targetProvider = PROVIDER_KIE;
    } else if (reasonLower.includes('kie')) {
      const unifKey = readEnvValue(env, 'UNIFICALLY_API_KEY');
      targetProvider = chaveSalpx(env) ? PROVIDER_SALPX : (unifKey ? PROVIDER_UNIFICALLY : PROVIDER_KIE);
    }
  }

  const result = await requestSunoGeneration({
    orderId,
    prompt: payload.prompt,
    tags: payload.tags,
    preferredProvider: targetProvider
  }, env);

  if (!result.ok) {
    await updateOrder(orderId, { sunoRetryReserved: false, updatedAt: new Date().toISOString() }, env).catch(() => {});
    // Sem nova tentativa em andamento: volta o pedido para a versão ativa (senão o painel mostra
    // "Nova versão sendo gerada" para sempre — caso Plínio Sula, 21/12/2026).
    await encerrarRegeracaoSemSucesso(orderId, env);
    return { retried: false, reason: 'nova_tentativa_falhou' };
  }

  try {
    const { getSupabaseEdge } = await import('./supabase-edge.js');
    const supabase = getSupabaseEdge(env);
    if (supabase) {
      await supabase.from('suno_tasks').update({
        retry_task_id: result.taskId,
        updated_at: new Date().toISOString()
      }).eq('id', taskId);
    }
  } catch (err) {
    console.warn('[suno] Falha ao encadear taskId de retentativa:', err.message);
  }

  const autoRetryCount = (Number(orderData.sunoAutoRetryCount) || 0) + 1;
  await updateOrder(orderId, {
    sunoAutoRetryCount: autoRetryCount,
    sunoRetryReserved: false,
    updatedAt: new Date().toISOString(),
  }, env).catch((err) => console.warn('[suno] Falha ao atualizar contador de retentativas:', err.message));

  return { retried: true, newTaskId: result.taskId };
}
