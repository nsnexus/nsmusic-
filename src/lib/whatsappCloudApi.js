import { getRequestContext } from '@cloudflare/next-on-pages';
import { formatToWhatsAppNumber } from './whatsappTemplates.js';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite.js';
import { resolverSiteUrl } from './siteUrl.js';

/** id do pedido dentro de um link de entrega (".../entrega?orderId=X"). */
export function orderIdDoLink(link) {
  const m = String(link || '').match(/[?&]orderId=([^&#]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

/**
 * Link de suporte das mensagens oficiais: o chat do site (/suporte), já no pedido do cliente.
 * Antes era o wa.me do número de suporte (troca pedida pelo dono do estúdio em 25/11/2026). Número
 * "NS-…" não identifica no chat (é adivinhável), então vai sem o pedido e o chat pede o WhatsApp.
 */
export function linkSuporteDoPedido(orderId, env = {}) {
  const base = resolverSiteUrl(env?.NEXT_PUBLIC_SITE_URL);
  const id = String(orderId || '').trim();
  return id && !/^NS-/i.test(id) ? `${base}/suporte?pedido=${encodeURIComponent(id)}` : `${base}/suporte`;
}

// WhatsApp Cloud API (API oficial da Meta) — usada só como RESERVA de envio.
//
// Escopo definido pelo dono do estúdio em 27/09/2026: ela existe para garantir as duas mensagens
// que não podem faltar — "sua música ficou pronta" e "pagamento confirmado". Não recebe mensagem,
// não atende cliente, não substitui a Evolution. É o paraquedas para quando o número da Evolution
// cair ou for suspenso (já aconteceu duas vezes).
//
// A DIFERENÇA QUE MANDA NO DESENHO: a Meta não deixa a empresa iniciar conversa com texto livre.
// Fora da janela de 24h desde a última mensagem do cliente, só passa TEMPLATE previamente aprovado
// por eles. E as nossas duas mensagens são sempre iniciadas por nós — a música fica pronta minutos
// depois do pedido, o pagamento cai quando cai. Por isso aqui só existe envio de template, com
// variáveis; texto livre é ignorado de propósito, para ninguém achar que funciona e descobrir na
// hora errada.
//
// Os templates precisam ser criados e aprovados no painel da Meta (WhatsApp Manager > Modelos de
// mensagem), em português do Brasil, categoria UTILITY. Ver docs/WHATSAPP_CLOUD_API.md.

const GRAPH_VERSION = 'v21.0';

// Aviso de pagamento aprovado com os botões "Receber minhas músicas" (resposta rápida, payload com o
// id do pedido) e "Acessar meu pedido" (URL). Ver src/lib/entregaMusicasWhatsapp.js.
export const TEMPLATE_ENTREGA = 'entrega_musicas_nsmusic';
export const PREFIXO_RECEBER_MUSICAS = 'receber_musicas:';

// Aviso de pagamento aprovado SÓ COM LINK (10/12/2026, pedido do dono): desde 01/10/2026 a Meta cobra
// cada mensagem de serviço, e o "Receber minhas músicas" mandava até 6 (texto + 4 áudios + botão) —
// R$ 765 em 7 dias. Agora vai 1 mensagem: o link do pedido para ouvir e baixar na página, o tutorial
// dos 3 pontinhos para quem não consegue baixar dentro do WhatsApp e o botão do suporte.
export const TEMPLATE_PAGAMENTO_LINK = 'pagamento_link_nsmusic';

export const TEXTO_ABRIR_NO_NAVEGADOR = '⚠️ Não conseguiu baixar? Toque nos *3 pontinhos (⋮)* no canto de cima da tela e escolha *Abrir no navegador*.';

/** Modelo do aviso de pagamento com link, no formato da API de criação de modelos da Meta. */
export function modeloPagamentoLinkParaMeta(nome = TEMPLATE_PAGAMENTO_LINK, siteUrl = 'https://nsmusic.ia.br') {
  return {
    name: nome,
    category: 'UTILITY',
    language: 'pt_BR',
    components: [
      { type: 'HEADER', format: 'TEXT', text: 'Pagamento confirmado!' }, // a Meta recusa emoji no cabeçalho
      {
        type: 'BODY',
        text: `Olá, {{1}}! 🎵 Seu pagamento foi efetuado com sucesso e suas músicas já estão prontas.\n\nToque em *Acessar meu pedido* para ouvir e baixar as músicas direto na página.\n\n${TEXTO_ABRIR_NO_NAVEGADOR}\n\nPrecisa de algum ajuste? Toque em *Falar com o suporte*.\n\nObrigado por escolher a NS Music! ❤️`,
        example: { body_text: [['Maria']] },
      },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'URL', text: 'Acessar meu pedido', url: `${siteUrl}/entrega?orderId={{1}}`, example: [`${siteUrl}/entrega?orderId=AbCdEf1234567890`] },
          { type: 'URL', text: 'Falar com o suporte', url: `${siteUrl}/suporte?pedido={{1}}`, example: [`${siteUrl}/suporte?pedido=AbCdEf1234567890`] },
        ],
      },
    ],
  };
}

/** Modelo do aviso de entrega, no formato da API de criação de modelos da Meta. */
export function modeloEntregaParaMeta(nome = TEMPLATE_ENTREGA, siteUrl = 'https://nsmusic.ia.br') {
  return {
    name: nome,
    category: 'UTILITY',
    language: 'pt_BR',
    components: [
      { type: 'HEADER', format: 'TEXT', text: 'Suas músicas estão prontas!' },
      {
        type: 'BODY',
        text: 'Olá, {{1}}! 🎵 Seu pagamento foi aprovado e as versões da sua música personalizada já estão disponíveis.\n\nToque em *Receber minhas músicas* para receber os arquivos de áudio aqui no WhatsApp. Para fazer o vídeo com fotos, toque em *Acessar meu pedido*.\n\nObrigado por escolher a NS Music! ❤️',
        example: { body_text: [['Maria']] },
      },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'Receber minhas músicas' },
          { type: 'URL', text: 'Acessar meu pedido', url: `${siteUrl}/entrega?orderId={{1}}`, example: [`${siteUrl}/entrega?orderId=AbCdEf1234567890`] },
        ],
      },
    ],
  };
}

/** Mensagem livre (texto, áudio, interativa) — só entrega dentro da janela de 24 h do cliente. */
export async function enviarMensagemCloud(phone, conteudo, env = {}) {
  const config = getCloudApiConfig(env);
  if (!config.enabled) return { success: false, error: 'Cloud API não configurada.' };
  const numero = formatToWhatsAppNumber(phone);
  if (!numero) return { success: false, error: 'Telefone inválido.' };
  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: numero, ...conteudo }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.messages?.length) return { success: true };
    const motivo = data?.error?.message || `HTTP ${res.status}`;
    console.warn(`[CloudAPI] Falha ao enviar mensagem (${conteudo?.type}):`, motivo);
    return { success: false, error: motivo };
  } catch (err) {
    console.warn(`[CloudAPI] Erro de rede ao enviar mensagem (${conteudo?.type}):`, err.message);
    return { success: false, error: err.message };
  }
}

export function getCloudApiConfig(env = {}) {
  let ctxEnv = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) ctxEnv = ctx.env;
  } catch (e) {}

  const ler = (nome) => String(env[nome] || ctxEnv[nome] || process.env[nome] || '').trim();

  const token = ler('WHATSAPP_ACCESS_TOKEN');
  const phoneNumberId = ler('WHATSAPP_PHONE_NUMBER_ID');

  return {
    token,
    phoneNumberId,
    // Nomes dos templates aprovados, configuráveis por variável para não exigir deploy quando um
    // template for recriado com outro nome.
    // Se a env apontar para um template legado que exige vídeo no header (ex: entrega_pedido_musica_video),
    // utiliza o modelo oficial de texto 'aviso_musica_pronta' aprovado na Meta.
    templateMusicaPronta: (() => {
      const t = ler('WHATSAPP_TEMPLATE_MUSICA');
      const isVideoTpl = ['entrega_pedido_musica_video', 'notificacao_pedido_pronto', 'atualizacao_pedido_musica', 'status_pedido_musica_video'].includes(t);
      return (!t || isVideoTpl) ? 'aviso_musica_pronta' : t;
    })(),
    templateMusicaProntaVideo: ler('WHATSAPP_TEMPLATE_MUSICA_VIDEO') || 'entrega_pedido_musica_video',
    templatePagamento: ler('WHATSAPP_TEMPLATE_PAGAMENTO') || 'confirmacao_pagamento_v2',
    templatePagamentoDownloads: ler('WHATSAPP_TEMPLATE_PAGAMENTO_DOWNLOADS') || 'confirmacao_pagamento_downloads',
    templatePagamentoV2: ler('WHATSAPP_TEMPLATE_PAGAMENTO_V2') || 'confirmacao_pagamento_v2',
    templateRecuperacao: ler('WHATSAPP_TEMPLATE_RECOVERY') || 'recuperacao_pedido_24h',
    templateEntrega: ler('WHATSAPP_TEMPLATE_ENTREGA') || TEMPLATE_ENTREGA,
    templatePagamentoLink: ler('WHATSAPP_TEMPLATE_PAGAMENTO_LINK') || TEMPLATE_PAGAMENTO_LINK,
    enabled: Boolean(token && phoneNumberId),
  };
}

/**
 * Envia um template aprovado pela Meta.
 *
 * @param {string} phone telefone do cliente
 * @param {string} templateName nome exato do template aprovado
 * @param {string[]} variaveis valores das variáveis {{1}}, {{2}}... na ordem
 * @param {{ buttonParam?: string }} opcoes opções extras como parâmetro de botão dinâmico
 * @returns {Promise<{success: boolean, provider?: string, error?: string}>}
 */
export async function sendCloudApiTemplate(phone, templateName, variaveis = [], { buttonParam, buttonParams, botoes, headerVideoUrl, headerImageUrl, languageCode = 'pt_BR' } = {}, env = {}) {
  const config = getCloudApiConfig(env);
  if (!config.enabled) {
    return { success: false, error: 'Cloud API não configurada (WHATSAPP_ACCESS_TOKEN/WHATSAPP_PHONE_NUMBER_ID).' };
  }

  const numero = formatToWhatsAppNumber(phone);
  if (!numero) return { success: false, error: 'Telefone inválido.' };

  const components = [];

  if (headerImageUrl) {
    components.push({
      type: 'header',
      parameters: [{ type: 'image', image: { link: String(headerImageUrl) } }],
    });
  } else if (headerVideoUrl) {
    components.push({
      type: 'header',
      parameters: [{ type: 'video', video: { link: String(headerVideoUrl) } }],
    });
  }

  if (variaveis.length > 0) {
    components.push({
      type: 'body',
      parameters: variaveis.map((v) => ({ type: 'text', text: String(v ?? '') })),
    });
  }

  if (Array.isArray(botoes) && botoes.length > 0) {
    // Botões na ordem do modelo: { tipo: 'quick_reply', payload } ou { tipo: 'url', parametro }.
    botoes.forEach((b, idx) => {
      if (b?.tipo === 'quick_reply') {
        components.push({ type: 'button', sub_type: 'quick_reply', index: String(idx), parameters: [{ type: 'payload', payload: String(b.payload || '') }] });
      } else if (b?.tipo === 'url' && b.parametro) {
        components.push({ type: 'button', sub_type: 'url', index: String(idx), parameters: [{ type: 'text', text: String(b.parametro) }] });
      }
    });
  } else if (Array.isArray(buttonParams) && buttonParams.length > 0) {
    buttonParams.forEach((param, idx) => {
      components.push({
        type: 'button',
        sub_type: 'url',
        index: String(idx),
        parameters: [{ type: 'text', text: String(param) }],
      });
    });
  } else if (buttonParam) {
    components.push({
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: String(buttonParam) }],
    });
  }

  const corpo = {
    messaging_product: 'whatsapp',
    to: numero,
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode || 'pt_BR' },
      ...(components.length > 0 ? { components } : {}),
    },
  };

  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(10000),
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok && data?.messages?.length) {
      return { success: true, provider: 'cloud_api', phoneUsed: numero };
    }

    // Se falhou por causa do componente de botão, tenta reenviar mantendo o header (se houver) e apenas com body:
    if (!res.ok && (buttonParam || (Array.isArray(buttonParams) && buttonParams.length > 0))) {
      console.warn('[CloudAPI] Falha com componente de botão, tentando envio sem botões...', data?.error?.message);
      return sendCloudApiTemplate(phone, templateName, variaveis, { headerImageUrl, headerVideoUrl }, env);
    }

    // Fallback bidirecional de parâmetros para compatibilidade com o template na Meta:
    // Se enviamos 4 variáveis e o template espera 3 (ou não aceita parâmetros no final):
    if (!res.ok && variaveis.length > 3 && (data?.error?.message?.includes('parameters') || data?.error?.message?.includes('localizable_params'))) {
      console.warn('[CloudAPI] Template espera 3 variáveis (sem parâmetro extra no final). Tentando com 3 variáveis...', data?.error?.message);
      return sendCloudApiTemplate(phone, templateName, [variaveis[0], variaveis[1], variaveis[2]], {}, env);
    }
    // Se enviamos 3 variáveis e o template exige 4 (incluindo link dinâmico de suporte):
    if (!res.ok && variaveis.length === 3 && (data?.error?.message?.includes('parameters') || data?.error?.message?.includes('localizable_params'))) {
      const linkSuporte = linkSuporteDoPedido(orderIdDoLink(variaveis[2]), env);
      console.warn('[CloudAPI] Template exige 4 variáveis. Tentando com link dinâmico de suporte...', data?.error?.message);
      return sendCloudApiTemplate(phone, templateName, [...variaveis, linkSuporte], {}, env);
    }

    // A mensagem de erro da Meta é específica e vale no log: template não aprovado, número não
    // cadastrado e token expirado dão erros bem diferentes, e adivinhar qual foi custa horas.
    const motivo = data?.error?.message || `HTTP ${res.status}`;
    console.warn('[CloudAPI] Falha ao enviar template:', templateName, motivo);
    return { success: false, error: motivo };
  } catch (err) {
    console.warn('[CloudAPI] Erro de rede:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * "Sua música ficou pronta" — com suporte a vídeo oficial no header e botão de liberar música.
 */
export async function enviarMusicaProntaCloud(phone, { cliente, homenageado, link }, env = {}) {
  const config = getCloudApiConfig(env);
  const linkSuporte = linkSuporteDoPedido(orderIdDoLink(link), env);

  const templateToUse = config.templateMusicaPronta || 'aviso_musica_pronta';
  const variaveis = [cliente, homenageado, link, linkSuporte];

  const res = await sendCloudApiTemplate(phone, templateToUse, variaveis, {}, env);
  if (res.success) return res;

  // Se falhou e o template usado não foi o modelo oficial sem vídeo 'aviso_musica_pronta', tenta ele agora
  if (templateToUse !== 'aviso_musica_pronta') {
    console.warn(`[CloudAPI] Template ${templateToUse} falhou, tentando fallback para o modelo oficial 'aviso_musica_pronta'...`);
    const fallbackRes = await sendCloudApiTemplate(phone, 'aviso_musica_pronta', variaveis, {}, env);
    if (fallbackRes.success) return fallbackRes;
  }

  return res;
}

/**
 * Envia notificação em inglês para clientes dos EUA via Meta Cloud API oficial.
 */
export async function enviarMusicaProntaUsCloud(phone, { cliente, homenageado, link }, env = {}) {
  const cfgSite = await lerConfigSite(env).catch(() => ({}));
  const numSuporte = normalizarNumeroWhatsapp(cfgSite?.whatsappSuporte) || WHATSAPP_SUPORTE_PADRAO;
  const linkSuporte = `https://wa.me/${numSuporte}`;

  const templateToUse = env.WHATSAPP_TEMPLATE_US_PREVIEW || 'song_preview_ready';
  const variaveis = [cliente || 'there', homenageado || 'someone special', link, linkSuporte];

  return sendCloudApiTemplate(phone, templateToUse, variaveis, { languageCode: 'en_US' }, env);
}

/**
 * "Pagamento confirmado" — com suporte a banner oficial no header e botões de download direto.
 */
export async function enviarPagamentoConfirmadoCloud(phone, { cliente, homenageado, link, orderId, audio1, audio2 }, env = {}) {
  const config = getCloudApiConfig(env);
  const baseUrl = resolverSiteUrl(env?.NEXT_PUBLIC_SITE_URL);
  const resolvedOrderId = orderId || (link ? link.match(/orderId=([^&]+)/)?.[1] : '') || '';
  const linkSuporte = linkSuporteDoPedido(resolvedOrderId, env);
  const nomeCliente = cliente || 'Cliente';
  const nomeHomenageado = homenageado || 'alguém especial';
  const resolvedLink = link || (resolvedOrderId ? `${baseUrl}/entrega?orderId=${resolvedOrderId}` : baseUrl);

  // 0. Aviso só com link (1 mensagem). O antigo "Receber minhas músicas" mandava até 6 mensagens de
  // serviço por pedido e não é mais usado (10/12/2026). Enquanto a Meta não aprovar o modelo novo,
  // a chamada falha e segue para o confirmacao_pagamento_v2, que também é só link.
  if (resolvedOrderId && !/^NS-/i.test(resolvedOrderId)) {
    const resLink = await sendCloudApiTemplate(
      phone,
      config.templatePagamentoLink,
      [nomeCliente],
      { botoes: [{ tipo: 'url', parametro: resolvedOrderId }, { tipo: 'url', parametro: resolvedOrderId }] },
      env
    );
    if (resLink.success) return { ...resLink, template: 'pagamento_link' };
    console.warn('[CloudAPI] Modelo de pagamento com link indisponível, usando o aviso de pagamento de sempre:', resLink.error);
  }

  // 1. Modelo oficial confirmacao_pagamento_v2 (Banner oficial no header + botões de download direto)
  if (resolvedOrderId) {
    const bannerUrl = `${baseUrl}/banner-whatsapp.jpg`;
    const resV2 = await sendCloudApiTemplate(
      phone,
      config.templatePagamentoV2,
      [nomeCliente, nomeHomenageado, resolvedLink],
      {
        headerImageUrl: bannerUrl,
        buttonParams: [resolvedOrderId, resolvedOrderId],
      },
      env
    );
    if (resV2.success) return resV2;
    console.warn('[CloudAPI] Template confirmacao_pagamento_v2 falhou, tentando template legado...', resV2.error);
  }

  // 2. Se os links de download direto estiverem disponíveis, tenta o template legado com downloads no texto
  if (audio1 && audio2) {
    const resDownloads = await sendCloudApiTemplate(
      phone,
      config.templatePagamentoDownloads,
      [nomeCliente, nomeHomenageado, audio1, audio2, resolvedLink, linkSuporte],
      {},
      env
    );
    if (resDownloads.success) return resDownloads;
    console.warn('[CloudAPI] Falha no template com downloads no texto, tentando template padrão...', resDownloads.error);
  }

  // 3. Fallback para o template padrão aprovado
  return sendCloudApiTemplate(
    phone,
    config.templatePagamento,
    [nomeCliente, nomeHomenageado, resolvedLink, linkSuporte],
    {},
    env
  );
}

/**
 * "Recuperação de pedido / PIX abandonado" — template oficial de marketing da Meta Cloud API.
 * Notifica leads que iniciaram checkout mas não concluíram o pagamento dentro da janela de 24 horas.
 *
 * Variáveis do corpo do template aprovado (pt_BR):
 *   {{1}}: Primeiro nome do cliente
 *   {{2}}: Nome do homenageado
 *   {{3}}: Link do pedido / entrega
 *   {{4}}: Link de suporte — o chat do site (/suporte) no pedido do cliente
 */
export async function enviarRecuperacaoCarrinhoCloud(phone, { cliente, homenageado, link, linkSuporte }, env = {}) {
  const config = getCloudApiConfig(env);
  const resolvedLinkSuporte = linkSuporte || linkSuporteDoPedido(orderIdDoLink(link), env);

  const templateToUse = config.templateRecuperacao || 'recuperacao_pedido_24h';
  const nomeCliente = cliente || 'Cliente';
  const nomeHomenageado = homenageado || 'alguém especial';
  const linkPedido = link || resolverSiteUrl(env?.NEXT_PUBLIC_SITE_URL);

  const variaveis = [nomeCliente, nomeHomenageado, linkPedido, resolvedLinkSuporte];

  return sendCloudApiTemplate(phone, templateToUse, variaveis, {}, env);
}


/**
 * Mensagem com botão "Continuar conversa" (cta_url) que leva ao chat de suporte do site.
 *
 * Mensagem interativa livre, sem template: a Meta só aceita dentro da janela de 24 h aberta pelo
 * cliente — quem chama garante isso (só responde a quem acabou de escrever).
 */
export async function enviarBotaoSuporteCloud(phone, { orderId = '' } = {}, env = {}) {
  const config = getCloudApiConfig(env);
  if (!config.enabled) return { success: false, error: 'Cloud API não configurada.' };

  const corpo = {
    messaging_product: 'whatsapp',
    to: formatToWhatsAppNumber(phone),
    type: 'interactive',
    interactive: {
      type: 'cta_url',
      body: { text: 'Oi! 👋 Para continuar seu atendimento, toque no botão abaixo. A conversa segue pelo nosso atendimento no site, onde você baixa sua música, ajusta, resolve o pagamento ou cria uma nova. 🎵' },
      footer: { text: 'NS Music · Atendimento' },
      action: {
        name: 'cta_url',
        parameters: { display_text: 'Continuar conversa', url: linkSuporteDoPedido(orderId, env) },
      },
    },
  };

  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.messages?.length) return { success: true };
    const motivo = data?.error?.message || `HTTP ${res.status}`;
    console.warn('[CloudAPI] Falha ao enviar o botão de suporte:', motivo);
    return { success: false, error: motivo };
  } catch (err) {
    console.warn('[CloudAPI] Erro de rede ao enviar o botão de suporte:', err.message);
    return { success: false, error: err.message };
  }
}
