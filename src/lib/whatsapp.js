import { tempoDigitando, tempoAnexo } from './humanizar.js';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { DOMINIO_CANONICO } from './siteUrl.js';
import { resolveDeliveryUrl, resolveCriarUrl, formatToWhatsAppNumber, cleanWhatsAppId, buildAudioDownloadLink } from './whatsappTemplates.js';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite.js';
import { enviarMusicaProntaCloud, enviarPagamentoConfirmadoCloud, getCloudApiConfig } from './whatsappCloudApi.js';
import { lerApiOficial } from './apiOficialConfig.js';
import { enviarPelaFrota, responderPeloChip, presencaPeloChip, frotaAtiva, clienteEmConversa, enfileirarAviso, avisosNaFila, tirarDaFila } from './frotaWhatsapp.js';
import { getSupabaseEdge as getSupabaseEdgeFila } from './supabase-edge.js';
import { textoMusicaPronta, textoPagamentoAprovado } from './avisosVariados.js';

export { resolveDeliveryUrl, resolveCriarUrl, formatToWhatsAppNumber, cleanWhatsAppId, buildAudioDownloadLink };

// Memória local de processos Edge para proteção anti-rajada e anti-spam imediata
const inMemoryPhoneMessageLocks = new Map();
const inMemoryPaymentConfirmedLocks = new Map();
const inMemoryMusicReadyLocks = new Map();
const PAYMENT_CONFIRMED_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutos de proteção por cliente
const MUSIC_READY_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutos de proteção para aviso de música pronta
const GENERAL_DUPLICATE_COOLDOWN_MS = 30 * 1000; // 30 segundos para a mesma mensagem exata

/**
 * Identifica se a execução atual é de teste unitário ou se o número é fictício/mock de teste.
 * NUNCA permite disparo de rede real para o WhatsApp durante testes.
 */
export function isTestOrMockPhone(phone) {
  if (
    process.env.NODE_ENV === 'test' ||
    process.env.VITEST ||
    Boolean(process.env.CI) ||
    process.env.IS_TEST === 'true'
  ) {
    return true;
  }
  const clean = String(phone || '').replace(/\D/g, '');
  if (!clean || clean === '5511999998888' || clean === '5511998887777' || clean.includes('999998888')) {
    return true;
  }
  return false;
}

/**
 * Trava central de deduplicação e limite de taxa de disparos para WhatsApp.
 * Protege contra envio em loop, rajadas concorrentes de múltiplos workers e testes automatizados.
 */
export async function shouldBlockWhatsAppMessage(phone, message, env = {}) {
  if (isTestOrMockPhone(phone)) {
    console.log(`[WhatsApp Guard] Bloqueado disparo para ambiente ou telefone de teste: ${phone}`);
    return { block: true, reason: 'test_environment_or_mock_number' };
  }

  const cleanPhone = String(phone || '').replace(/\D/g, '');
  const now = Date.now();
  const isPaymentMsg = /pagamento.*(?:confirmado|aprovado|caiu)|🎉.*pagamento/i.test(message);
  const isMusicReadyMsg = /musica_pronta|música.*pronta/i.test(message);

  if (isPaymentMsg || isMusicReadyMsg) {
    const lockType = isPaymentMsg ? 'payment' : 'music_ready';
    const cooldownMs = isPaymentMsg ? PAYMENT_CONFIRMED_COOLDOWN_MS : MUSIC_READY_COOLDOWN_MS;
    const memoryMap = isPaymentMsg ? inMemoryPaymentConfirmedLocks : inMemoryMusicReadyLocks;

    const lastSent = memoryMap.get(cleanPhone);
    if (lastSent && (now - lastSent < cooldownMs)) {
      console.warn(`[WhatsApp Anti-Spam] Mensagem de ${lockType} para ${cleanPhone} descartada (cooldown de 15min ativo, enviado há ${Math.round((now - lastSent) / 1000)}s).`);
      return { block: true, reason: `${lockType}_cooldown` };
    }

    // Trava distribuída na tabela config do Supabase (para proteger entre múltiplos workers da Cloudflare e requisições simultâneas)
    try {
      const { getSupabaseEdge } = await import('./supabase-edge.js');
      const supabase = getSupabaseEdge(env);
      if (supabase) {
        const lockKey = `lock_${lockType}_sent_${cleanPhone}`;
        const { data: existingLock } = await supabase.from('config').select('valor').eq('chave', lockKey).maybeSingle();
        if (existingLock?.valor?.at) {
          const sentAt = Date.parse(existingLock.valor.at);
          if (!Number.isNaN(sentAt) && (now - sentAt < cooldownMs)) {
            console.warn(`[WhatsApp Anti-Spam] Trava distribuída ativa no Supabase para ${cleanPhone} (${lockType}). Descartando disparo repetido.`);
            return { block: true, reason: `${lockType}_distributed_lock` };
          }
        }
      }
    } catch (e) {
      console.warn('[WhatsApp Anti-Spam] Erro ao verificar trava distribuída em config:', e.message);
    }
  } else {
    // Para mensagens comuns, descarta se a exata mesma mensagem foi enviada ao mesmo número há menos de 30s
    const hash = `${cleanPhone}:${String(message).slice(0, 60)}`;
    const lastSentGeneral = inMemoryPhoneMessageLocks.get(hash);
    if (lastSentGeneral && (now - lastSentGeneral < GENERAL_DUPLICATE_COOLDOWN_MS)) {
      console.warn(`[WhatsApp Anti-Spam] Mensagem idêntica para ${cleanPhone} descartada (enviada há ${Math.round((now - lastSentGeneral) / 1000)}s).`);
      return { block: true, reason: 'duplicate_message_cooldown' };
    }
    inMemoryPhoneMessageLocks.set(hash, now);
  }

  return { block: false };
}

/**
 * Consolida a trava de envio com sucesso após confirmação do provedor (Cloud API ou Evolution).
 */
export async function recordWhatsAppSentSuccess(phone, type = 'music_ready', env = {}) {
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanPhone) return;
  const memoryMap = type === 'payment' ? inMemoryPaymentConfirmedLocks : inMemoryMusicReadyLocks;
  memoryMap.set(cleanPhone, Date.now());

  try {
    const { getSupabaseEdge } = await import('./supabase-edge.js');
    const supabase = getSupabaseEdge(env);
    if (supabase) {
      await supabase.from('config').upsert({
        chave: `lock_${type}_sent_${cleanPhone}`,
        valor: { at: new Date().toISOString() },
        updated_at: new Date().toISOString()
      });
    }
  } catch (e) {
    console.warn(`[WhatsApp Anti-Spam] Erro ao registrar trava de sucesso para ${cleanPhone}:`, e.message);
  }
}

let cachedEvoConfig = null;
let lastEvoFetchTime = 0;

export const getEvolutionConfig = async (env = {}) => {
  let ctxEnv = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) ctxEnv = ctx.env;
  } catch (e) {}

  const baseUrl = (env?.EVOLUTION_API_URL || ctxEnv?.EVOLUTION_API_URL || process.env?.EVOLUTION_API_URL || '').replace(/\/$/, '');
  const instanceName = env?.EVOLUTION_INSTANCE_NAME || ctxEnv?.EVOLUTION_INSTANCE_NAME || process.env?.EVOLUTION_INSTANCE_NAME || '';
  const token = env?.EVOLUTION_API_KEY || ctxEnv?.EVOLUTION_API_KEY || process.env?.EVOLUTION_API_KEY || '';

  if (baseUrl && instanceName && token) {
    return { baseUrl, instanceName, token, enabled: true };
  }

  // Fallback seguro: carregar da tabela `config` do Supabase (chave: 'evolution')
  const now = Date.now();
  if (cachedEvoConfig && (now - lastEvoFetchTime < 60000)) {
    return cachedEvoConfig;
  }

  try {
    const { getSupabaseEdge } = await import('./supabase-edge.js');
    const supabase = getSupabaseEdge(env);
    if (supabase) {
      const { data } = await supabase.from('config').select('valor').eq('chave', 'evolution').maybeSingle();
      if (data?.valor?.baseUrl && data?.valor?.apiKey && data?.valor?.instanceName) {
        cachedEvoConfig = {
          baseUrl: String(data.valor.baseUrl).replace(/\/$/, ''),
          instanceName: String(data.valor.instanceName),
          token: String(data.valor.apiKey),
          enabled: true,
        };
        lastEvoFetchTime = now;
        return cachedEvoConfig;
      }
    }
  } catch (err) {
    console.warn('[WhatsApp] Falha ao consultar config/evolution no Supabase:', err.message);
  }

  return { baseUrl, instanceName, token, enabled: Boolean(baseUrl && instanceName && token) };
};

/**
 * Simula status de presença ("composing" = digitando..., "recording" = gravando áudio...) via Evolution API
 */
export const sendWhatsAppPresence = async (phone, presence = 'composing', env = {}) => {
  if (isTestOrMockPhone(phone)) return;
  const formattedNumber = formatToWhatsAppNumber(phone);
  if (!formattedNumber) return;

  const evoConfig = await getEvolutionConfig(env);
  // Cliente da frota: o "digitando…" aparece no chip dele, não no número antigo.
  if (evoConfig.enabled && await presencaPeloChip(env, phone, presence, { evoBase: evoConfig })) return;
  if (evoConfig.enabled) {
    try {
      await fetch(`${evoConfig.baseUrl}/chat/sendPresence/${evoConfig.instanceName}`, {
        method: 'POST',
        headers: {
          'apikey': evoConfig.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          number: formattedNumber,
          presence: presence,
          delay: 1200,
        }),
        signal: AbortSignal.timeout(4000),
      }).catch(() => {});
    } catch (e) {}
  }
};

export const sendWApiPresence = sendWhatsAppPresence;

/**
 * Envia uma mensagem de texto via Evolution API (VPS própria)
 */
export const sendEvolutionTextMessage = async (phone, message, env = {}) => {
  if (isTestOrMockPhone(phone)) {
    return { success: true, mocked: true };
  }

  const { baseUrl, instanceName, token, enabled } = await getEvolutionConfig(env);
  const formattedNumber = formatToWhatsAppNumber(phone);

  if (!formattedNumber || !enabled) {
    return { success: false, error: 'Evolution API não configurado ou número inválido.' };
  }

  const numbersToSend = [formattedNumber];
  if (formattedNumber.startsWith('55') && formattedNumber.length === 13 && formattedNumber[4] === '9') {
    const withoutNine = `${formattedNumber.substring(0, 4)}${formattedNumber.substring(5)}`;
    numbersToSend.push(withoutNine);
  }

  let lastError = '';
  for (let i = 0; i < numbersToSend.length; i++) {
    const num = numbersToSend[i];
    try {
      console.log(`[Evolution API] Enviando mensagem (variante ${i + 1}/${numbersToSend.length})...`);
      const res = await fetch(`${baseUrl}/message/sendText/${instanceName}`, {
        method: 'POST',
        headers: {
          'apikey': token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          number: num,
          text: message,
          // "digitando…" antes de chegar (até 3,5 s aqui: este envio roda dentro de outros fluxos).
          delay: Math.min(tempoDigitando(message), 3500),
        }),
        signal: AbortSignal.timeout(14000),
      });

      if (res.ok) {
        console.log('[Evolution API] ✅ Mensagem enviada com sucesso pela VPS.');
        return { success: true, provider: 'evolution', phoneUsed: num };
      }

      const errData = await res.json().catch(() => ({}));
      lastError = JSON.stringify(errData?.response?.message || errData?.message || `HTTP ${res.status}`);
      console.error(`[Evolution API] Erro ao enviar (variante ${i + 1}):`, res.status, lastError);
    } catch (err) {
      lastError = err.message;
      console.error(`[Evolution API] Falha de rede (variante ${i + 1}):`, err.message);
    }
  }

  return { success: false, error: lastError };
};

/**
 * Envia mensagem de texto via Evolution API (VPS própria)
 */
export const sendWhatsAppTextMessage = async (phone, message, env = {}) => {
  const formattedNumber = formatToWhatsAppNumber(phone);
  if (!formattedNumber) {
    return { success: false, error: 'Telefone inválido ou não informado.' };
  }

  // Trava central anti-spam / anti-loop / ambiente de teste
  const guard = await shouldBlockWhatsAppMessage(phone, message, env);
  if (guard.block) {
    return { success: true, ignored: guard.reason, phoneUsed: formattedNumber };
  }

  const evoConfig = await getEvolutionConfig(env);
  if (!evoConfig.enabled) {
    return { success: false, error: 'Evolution API não configurado na VPS.' };
  }

  // Cliente que conversa com um chip da frota recebe a resposta pelo mesmo chip.
  const peloChip = await responderPeloChip(env, phone, message, { evoBase: evoConfig });
  if (peloChip.success) return peloChip;

  return await sendEvolutionTextMessage(phone, message, env);
};

export const sendWApiTextMessage = sendWhatsAppTextMessage;
export const sendTextMessage = sendWhatsAppTextMessage;

/**
 * Último recurso de envio: a API oficial da Meta (Cloud API).
 *
 * Vale só para as duas mensagens que não podem faltar — "música pronta" e "pagamento confirmado" —
 * porque são as que envolvem produto entregue e dinheiro recebido. O número da Evolution já foi
 * suspenso duas vezes; quando isso acontece, quem pagou fica sem receber nada e sem saber por quê.
 *
 * Não é migração: a Evolution continua sendo o canal que conversa com o cliente. Aqui só sai
 * template aprovado, porque a Meta não deixa a empresa iniciar conversa com texto livre.
 *
 * @param {object} resultado o resultado da tentativa pelos provedores principais
 * @param {() => Promise<object>} enviar função que dispara o template correspondente
 */
const comFallbackCloudApi = async (resultado, enviar, env = {}) => {
  // Sucesso ou bloqueio proposital (teste, anti-spam, anti-loop) não acionam a reserva — repetir
  // pela Meta uma mensagem que a trava acabou de barrar recriaria exatamente o spam que ela evita.
  if (resultado?.success) return resultado;
  if (!getCloudApiConfig(env).enabled) return resultado;

  console.warn('[WhatsApp] Evolution falhou. Acionando Cloud API (Meta)...', resultado?.error);
  const cloud = await enviar();
  if (cloud.success) return cloud;

  return { success: false, error: `${resultado?.error || 'falha nos provedores principais'} | cloud_api: ${cloud.error}` };
};

function enviarCloudPorTipo(phone, tipo, dados, env) {
  return tipo === 'payment'
    ? enviarPagamentoConfirmadoCloud(phone, dados, env)
    : enviarMusicaProntaCloud(phone, dados, env);
}

/**
 * Ordem de envio dos avisos automáticos (desde 17/12/2026, para cortar o custo da API oficial):
 *   1. frota de chips (src/lib/frotaWhatsapp.js) — o chip do cliente e, se cair, os outros;
 *   2. o número antigo da Evolution (EVOLUTION_INSTANCE_NAME), se a frota falhar ou não existir;
 *   3. a API oficial da Meta, só como última reserva (se a "reserva" estiver ligada no painel).
 * Com a API oficial LIGADA no painel, ela vai primeiro e a frota vira a reserva.
 * Antes era o contrário (oficial primeiro), o que custou ~R$ 4 mil em 18 dias.
 *
 * Com a frota ligada, o aviso espera o cliente chamar (botão "Receber pelo WhatsApp" do site) — ver
 * a fila em src/lib/frotaWhatsapp.js. `esperarCliente: false` é o agendador mandando o que venceu.
 */
async function enviarComFrotaPrimeiro(phone, { tipo, textoFrota, textoEvolution, cloud }, env = {}, { esperarCliente = true } = {}) {
  const erros = [];
  const cloudPronta = Boolean(cloud) && getCloudApiConfig(env).enabled;
  // Interruptor do painel (src/lib/apiOficialConfig.js): API oficial ligada = ela manda primeiro.
  const oficial = await lerApiOficial(env);
  if (oficial.ativa && cloudPronta) {
    const res = await enviarCloudPorTipo(phone, tipo, cloud, env);
    if (res.success) {
      await recordWhatsAppSentSuccess(phone, tipo, env);
      return res;
    }
    erros.push(`cloud_api: ${res.error || 'falha'}`);
    console.warn(`[WhatsApp] API oficial (ligada no painel) falhou (${tipo}). Tentando pelos chips.`);
    // Não espera o cliente chamar: o aviso já está atrasado.
    esperarCliente = false;
  }
  const evoConfig = await getEvolutionConfig(env);

  if (evoConfig.enabled && !isTestOrMockPhone(phone)) {
    if (esperarCliente && await frotaAtiva(env, evoConfig) && !(await clienteEmConversa(env, phone))) {
      const naFila = await enfileirarAviso(env, phone, { tipo, textoFrota, textoEvolution, cloud });
      if (naFila) return { success: true, provider: 'frota_fila', queued: true, phoneUsed: formatToWhatsAppNumber(phone) };
    }
    const frota = await enviarPelaFrota(env, phone, textoFrota, { evoBase: evoConfig });
    if (frota.success) {
      await recordWhatsAppSentSuccess(phone, tipo, env);
      return frota;
    }
    if (!frota.semFrota) erros.push(frota.error);
  }

  if (evoConfig.enabled) {
    const evoRes = await sendEvolutionTextMessage(phone, textoEvolution, env);
    if (evoRes.success) {
      await recordWhatsAppSentSuccess(phone, tipo, env);
      return evoRes;
    }
    erros.push(`evolution: ${evoRes.error}`);
  }

  if (cloudPronta && !oficial.ativa && oficial.reserva) {
    console.warn(`[WhatsApp] Chips e Evolution falharam (${tipo}). Usando a API oficial como reserva.`);
    const res = await enviarCloudPorTipo(phone, tipo, cloud, env);
    if (res.success) {
      await recordWhatsAppSentSuccess(phone, tipo, env);
      return res;
    }
    erros.push(`cloud_api: ${res.error || 'falha'}`);
  }

  return { success: false, error: erros.join(' | ') || 'Nenhum provedor de WhatsApp configurado (chips / Evolution / Cloud API).' };
}

/**
 * Agendador (/api/cron/recover): manda os avisos da fila cujo prazo para o cliente chamar venceu.
 * Mesma ordem de sempre — chips, Evolution antiga, API oficial.
 */
export async function processarFilaDaFrota(env = {}, { prazoMs = 20000 } = {}) {
  const inicio = Date.now();
  const supabase = getSupabaseEdgeFila(env);
  if (!supabase) return { enviados: 0, falhas: 0 };
  const vencidos = await avisosNaFila(supabase, { soVencidos: true });
  let enviados = 0;
  let falhas = 0;
  for (const item of vencidos) {
    // O que não couber no tempo fica na fila para o próximo agendamento.
    if (Date.now() - inicio > prazoMs) break;
    const v = item.valor;
    // Tira antes de mandar: se este agendamento e o próximo se sobrepuserem, ninguém manda duas vezes.
    await tirarDaFila(supabase, item.chave);
    const r = await enviarComFrotaPrimeiro(v.telefone, v, env, { esperarCliente: false });
    if (r.success) enviados += 1;
    else { falhas += 1; console.warn(`[frota] Aviso da fila (${v.tipo}) não saiu:`, r.error); }
  }
  return { enviados, falhas };
}

/**
 * Webhook do chip: o cliente acabou de escrever. Se havia aviso esperando por ele, sai agora como
 * resposta na conversa que ELE abriu (o envio mais seguro que existe para o chip).
 * @returns {Promise<number>} quantos avisos saíram
 */
export async function entregarFilaDoCliente(phone, env = {}) {
  const supabase = getSupabaseEdgeFila(env);
  if (!supabase) return 0;
  const itens = await avisosNaFila(supabase, { telefone: phone });
  let enviados = 0;
  for (const item of itens) {
    await tirarDaFila(supabase, item.chave);
    const r = await enviarComFrotaPrimeiro(phone, item.valor, env, { esperarCliente: false });
    if (r.success) enviados += 1;
  }
  return enviados;
}

/** Primeiro nome, porque nenhum template da Meta fica bem com nome completo. */
const primeiroNome = (nome) => String(nome || '').trim().split(/\s+/)[0] || 'Cliente';

/**
 * Monta o texto de legenda para envio da prévia de vídeo leve no WhatsApp.
 * Obtém dinamicamente o WhatsApp de suporte configurado pelo admin no painel.
 */
export async function buildPreviewVideoCaption({ customerName, honoreeName, deliveryUrl }, env = {}) {
  const nome = primeiroNome(customerName);
  const saudacao = nome ? `Olá, ${nome}! 🎵✨` : 'Olá! 🎵✨';
  const paraQuem = honoreeName ? ` para ${honoreeName}` : '';
  const cfgSite = await lerConfigSite(env).catch(() => ({}));
  const numSuporte = normalizarNumeroWhatsapp(cfgSite?.whatsappSuporte) || WHATSAPP_SUPORTE_PADRAO;

  return `${saudacao}

A música exclusiva que você criou${paraQuem} acabou de ficar pronta no nosso estúdio!
Dá o play para ouvir a prévia de 60 segundos com a capa oficial da sua música. Ficou emocionante demais! 🎶

👉 Acesse a página abaixo para ouvir as versões completas e liberar o download dos seus MP3 em alta qualidade:
${deliveryUrl}

⚠️ *Esta é uma mensagem automática.* Caso precise de suporte, fale com o administrador no WhatsApp: https://wa.me/${numSuporte}`;
}

/**
 * Envia arquivo de mídia (vídeo / áudio / imagem) via Evolution API na VPS
 */
export const sendEvolutionMediaMessage = async (phone, { mediaUrl, caption, fileName = 'previa_musica.mp4', mediaType = 'video', mimeType = 'video/mp4' }, env = {}) => {
  if (isTestOrMockPhone(phone)) {
    return { success: true, mocked: true };
  }

  const { baseUrl, instanceName, token, enabled } = await getEvolutionConfig(env);
  const formattedNumber = formatToWhatsAppNumber(phone);

  if (!formattedNumber || !enabled) {
    return { success: false, error: 'Evolution API não configurado ou número inválido.' };
  }

  const numbersToSend = [formattedNumber];
  if (formattedNumber.startsWith('55') && formattedNumber.length === 13 && formattedNumber[4] === '9') {
    const withoutNine = `${formattedNumber.substring(0, 4)}${formattedNumber.substring(5)}`;
    numbersToSend.push(withoutNine);
  }

  let lastError = '';
  for (let i = 0; i < numbersToSend.length; i++) {
    const num = numbersToSend[i];
    try {
      console.log(`[Evolution API] Enviando mídia (${mediaType}) (variante ${i + 1}/${numbersToSend.length})...`);
      const res = await fetch(`${baseUrl}/message/sendMedia/${instanceName}`, {
        method: 'POST',
        headers: {
          'apikey': token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          number: num,
          mediatype: mediaType,
          mimetype: mimeType,
          caption: caption,
          media: mediaUrl,
          fileName: fileName,
          delay: tempoAnexo(),
        }),
        signal: AbortSignal.timeout(18000),
      });

      if (res.ok) {
        console.log('[Evolution API] ✅ Mídia enviada com sucesso pela VPS.');
        return { success: true, provider: 'evolution', phoneUsed: num };
      }

      const errData = await res.json().catch(() => ({}));
      lastError = JSON.stringify(errData?.response?.message || errData?.message || `HTTP ${res.status}`);
      console.error(`[Evolution API] Erro ao enviar mídia (variante ${i + 1}):`, res.status, lastError);
    } catch (err) {
      lastError = err.message;
      console.error(`[Evolution API] Falha de rede ao enviar mídia (variante ${i + 1}):`, err.message);
    }
  }

  return { success: false, error: lastError };
};


/**
 * Envia a mensagem de "música pronta" avisando que as 2 versões ficaram prontas com o link de entrega.
 * Disparado EXCLUSIVAMENTE via API Oficial da Meta (WhatsApp Cloud API).
 */
export const sendMusicReadyTemplate = async (phone, { customerName, honoreeName, deliveryUrl, videoUrl, orderData }, env = {}) => {
  const name = customerName || 'Cliente';
  const honoree = honoreeName || 'alguém especial';
  const url = deliveryUrl || DOMINIO_CANONICO;

  // Trava anti-spam / teste / duplicação
  const guard = await shouldBlockWhatsAppMessage(phone, `musica_pronta_${url}`, env);
  if (guard.block) {
    return { success: true, ignored: guard.reason, phoneUsed: formatToWhatsAppNumber(phone) };
  }

  const cfgSite = await lerConfigSite(env).catch(() => ({}));
  const supportPhone = normalizarNumeroWhatsapp(cfgSite?.whatsappSuporte) || WHATSAPP_SUPORTE_PADRAO;

  const cleanSupport = normalizarNumeroWhatsapp(supportPhone) || WHATSAPP_SUPORTE_PADRAO;
  const message = `${primeiroNome(name) ? `Oi, ${primeiroNome(name)}! ` : 'Oi! '}A música de ${honoree} ficou pronta. 🎧

Gravei 2 versões, com arranjos diferentes, pra você escolher. Dá o play e ouça aqui:
${url}

Qualquer coisa que precisar (ajustar a letra, mudar o ritmo, baixar), é só me responder por aqui.`;
  const legacyMessage = `${message.split('\n\nQualquer coisa')[0]}

⚠️ *Esta é uma mensagem automática.* Caso precise de suporte ou queira falar conosco, chame o administrador no WhatsApp: https://wa.me/${cleanSupport}`;

  return enviarComFrotaPrimeiro(phone, {
    tipo: 'music_ready',
    textoFrota: textoMusicaPronta({ nome: primeiroNome(customerName || ''), homenageado: honoree, url }),
    textoEvolution: legacyMessage,
    cloud: { cliente: primeiroNome(name), homenageado: honoree, link: url },
  }, env);
};

/**
 * Verifica se o pedido inclui acesso ao Vídeo Homenagem em qualquer uma das propriedades possíveis
 */
export const isVideoPurchased = (orderData = {}) => {
  if (!orderData) return false;
  return Boolean(
    orderData.hasVideoAccess ||
    orderData.videoAddonPaid ||
    orderData.paymentIntentSku === 'combo' ||
    orderData.paymentIntentSku === 'video_addon' ||
    orderData.addons?.wantsVideo ||
    orderData.selectedPackage === 'combo' ||
    orderData.includeVideo
  );
};

/**
 * Envia mensagem de confirmação de pagamento aprovado com links diretos de áudio e oferta do vídeo homenagem.
 * Dispara via Meta Cloud API Oficial com contingência automática para Evolution API na VPS.
 */
export const sendPaymentApprovedTemplate = async (phone, { customerName, honoreeName, deliveryUrl, audioUrls, hasVideoAccess, orderData }, env = {}) => {
  const name = customerName || 'Cliente';
  const honoree = honoreeName || 'alguém especial';
  const url = deliveryUrl || DOMINIO_CANONICO;

  // Trava anti-spam / cooldown de 15min para confirmação de pagamento
  const guard = await shouldBlockWhatsAppMessage(phone, 'pagamento aprovado', env);
  if (guard.block) {
    return { success: true, ignored: guard.reason, phoneUsed: formatToWhatsAppNumber(phone) };
  }

  const urls = Array.isArray(audioUrls) ? audioUrls.filter(Boolean) : [];
  const v1 = urls[0] ? buildAudioDownloadLink(urls[0], `NS-Music-${honoree}-Versao-1.mp3`) : url;
  const v2 = urls[1] ? buildAudioDownloadLink(urls[1], `NS-Music-${honoree}-Versao-2.mp3`) : v1;
  const orderId = orderData?.id || orderData?.orderNumber || (url.match(/orderId=([^&]+)/)?.[1]) || '';

  const audiosList = urls
    .map((link, idx) => `🎵 *Download Direto - Versão ${idx + 1}:*\n${buildAudioDownloadLink(link, `NS-Music-${honoree}-Versao-${idx + 1}.mp3`)}`)
    .join('\n\n');
  const videoBlock = hasVideoAccess
    ? `\n\n🎬 *Vídeo Homenagem:* O vídeo também está liberado! É só enviar de 10 a 20 fotos nessa mesma página que sincronizamos com a música. 📸`
    : `\n\n🎬 *Deseja transformar em Vídeo?* Dá pra transformar em um lindo vídeo emocionante com as fotos de ${honoree} por apenas R$ 6,90 nessa mesma página.`;

  const message = `${primeiroNome(name) ? `Olá, ${primeiroNome(name)}! ` : 'Olá! '}Seu pagamento foi confirmado com sucesso! 🎉 A música de *${honoree}* está 100% liberada.

${audiosList ? `${audiosList}\n\n` : ''}📱 *Acessar página completa do seu pedido:*
${url}${videoBlock}

💡 *Dica:* Se a página abrir dentro do WhatsApp, toque nos 3 pontinhos no topo (Android) ou no ícone do Safari (🧭) no rodapé e escolha *"Abrir no Navegador"* para salvar os MP3s direto na sua pasta de Downloads.

Qualquer dúvida ou se precisar de alguma coisa, é só me chamar por aqui! Muito obrigado pela confiança! 💜`;

  return enviarComFrotaPrimeiro(phone, {
    tipo: 'payment',
    textoFrota: textoPagamentoAprovado({
      nome: primeiroNome(customerName || ''),
      homenageado: honoree,
      url,
      downloads: urls.map((link, idx) => buildAudioDownloadLink(link, `NS-Music-${honoree}-Versao-${idx + 1}.mp3`)),
      temVideo: Boolean(hasVideoAccess),
    }),
    textoEvolution: message,
    cloud: {
      cliente: primeiroNome(name),
      homenageado: honoree,
      link: url,
      orderId,
      audio1: v1,
      audio2: v2,
    },
  }, env);
};

/**
 * Envia mensagem de recuperação de carrinho (DESATIVADO).
 * O cliente já recebe a notificação da música pronta diretamente pela API Oficial da Meta (Cloud API).
 * O envio desta mensagem via API não oficial (Evolution) foi completamente desativado.
 */
export const sendRecoveryTemplate = async (phone, templateName, { customerName, deliveryUrl }, env = {}) => {
  console.log(`[WhatsApp] Envio de recuperação (sendRecoveryTemplate) desativado para ${phone}`);
  return { success: true, ignored: 'desativado_musica_ja_enviada_oficial' };
};

/**
 * Lembrete de prévia não ouvida (DESATIVADO: cliente já é notificado pelo WhatsApp via API oficial assim que a música fica pronta).
 */
export const sendPreviewNudgeTemplate = async (phone, { customerName, honoreeName, deliveryUrl }, env = {}) => {
  console.log(`[WhatsApp] Envio de prévia não ouvida (sendPreviewNudgeTemplate) desativado para ${phone}`);
  return { success: true, ignored: 'desativado' };
};

/**
 * Envia texto livre
 */
export const sendFreeTextReply = async (phone, message, env = {}) => {
  return await sendWApiTextMessage(phone, message, env);
};
