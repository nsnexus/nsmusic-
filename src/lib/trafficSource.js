// Rastreamento e atribuição de plataforma de tráfego/conversão
// Suporta: Facebook & Instagram Ads (Meta), TikTok Ads, Google Ads, Orgânico e Direto.
// Compatível com Cloudflare Pages Edge e Next.js App Router.

import { getPriceForSku, SKU_PRICES } from './pricing.js';
import { hasMusicaGerada } from './stats.js';
import { isStripePayment, calculateStripeFee } from './paymentFees.js';
import { KIE_VALOR_GUARDADO } from './dolarCartao.js';

export { hasMusicaGerada };

export const TRAFFIC_STORAGE_KEY = 'nsmusic_traffic_source';

/**
 * Normaliza número de telefone para chave de comparação (remove DDI 55, símbolos, etc.)
 */
export function getComparablePhone(phone) {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  // Se começar com DDI 55 do Brasil e tiver 12 ou 13 dígitos (55 + DDD + 8 ou 9 dígitos)
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    return digits.slice(2);
  }
  return digits;
}

/**
 * Compara se dois telefones pertencem ao mesmo número no padrão brasileiro
 */
export function arePhonesMatching(p1, p2) {
  const c1 = getComparablePhone(p1);
  const c2 = getComparablePhone(p2);
  if (!c1 || !c2) return false;
  if (c1 === c2) return true;
  // Se ambos tiverem pelo menos 10 dígitos (DDD + 8 ou 9 dígitos)
  if (c1.length >= 10 && c2.length >= 10) {
    return c1.slice(0, 2) === c2.slice(0, 2) && c1.slice(-8) === c2.slice(-8);
  }
  return false;
}

/**
 * Gera uma chave normalizada de telefone para busca O(1) em Map.
 * Compatível com a regra de arePhonesMatching (DDD + últimos 8 dígitos).
 */
export function getPhoneMatchKey(rawPhone) {
  const c = getComparablePhone(rawPhone);
  if (!c) return '';
  if (c.length >= 10) {
    return `${c.slice(0, 2)}_${c.slice(-8)}`;
  }
  return c;
}

// Cache de indexação em memória para eliminar busca quadrática O(N²) em grandes listas de pedidos.
// WeakMap permite coleta de lixo automática quando a lista de pedidos for descartada.
const platformIndexCache = new WeakMap();

function getPlatformIndexes(allOrders) {
  let index = platformIndexCache.get(allOrders);
  if (index) return index;

  const byId = new Map();
  const byPhone = new Map();
  const byEmail = new Map();

  for (let i = 0; i < allOrders.length; i++) {
    const other = allOrders[i];
    if (!other) continue;

    if (other.id) byId.set(String(other.id), other);
    if (other.orderNumber) byId.set(String(other.orderNumber), other);
    if (other.order_number) byId.set(String(other.order_number), other);

    const otherExtras = (other.extras && typeof other.extras === 'object') ? other.extras : {};
    let paidPlat = null;

    if (other.ttclid || otherExtras.ttclid) paidPlat = 'tiktok_ads';
    else if (other.fbclid || otherExtras.fbclid) paidPlat = 'facebook_ads';
    else if (other.gclid || otherExtras.gclid) paidPlat = 'google_ads';
    else {
      const oUtmSource = String(other.utmSource || otherExtras.utmSource || otherExtras.utm_source || '').toLowerCase();
      const oUtmCampaign = String(other.utmCampaign || otherExtras.utmCampaign || otherExtras.utm_campaign || '').toLowerCase();
      if (/tiktok|bytedance|\btt\b|tt_/i.test(oUtmSource) || /tiktok|bytedance/i.test(oUtmCampaign)) paidPlat = 'tiktok_ads';
      else if (/facebook|meta|\bfb\b|instagram|\big\b|ig_/i.test(oUtmSource) || /facebook|instagram/i.test(oUtmCampaign)) paidPlat = 'facebook_ads';
      else if (/google|adwords|\bgads\b/i.test(oUtmSource) || /google_ads|gads/i.test(oUtmCampaign)) paidPlat = 'google_ads';
      else {
        const oRaw = String(other.trafficSource || otherExtras.trafficSource || other.platform || otherExtras.platform || '').toLowerCase();
        if (oRaw === 'tiktok_ads' || oRaw === 'tiktok') paidPlat = 'tiktok_ads';
        else if (oRaw === 'facebook_ads' || oRaw === 'facebook' || oRaw === 'meta_ads') paidPlat = 'facebook_ads';
        else if (oRaw === 'google_ads' || oRaw === 'google') paidPlat = 'google_ads';
      }
    }

    if (paidPlat) {
      const pKey = getPhoneMatchKey(other.customerPhone || other.customer_phone || otherExtras.customerPhone || otherExtras.customer_phone);
      if (pKey && !byPhone.has(pKey)) byPhone.set(pKey, paidPlat);

      const e = String(other.customerEmail || other.customer_email || otherExtras.customerEmail || otherExtras.customer_email || '').trim().toLowerCase();
      if (e && !byEmail.has(e)) byEmail.set(e, paidPlat);
    }
  }

  index = { byId, byPhone, byEmail };
  platformIndexCache.set(allOrders, index);
  return index;
}

export const PLATFORMS = {
  facebook_ads: {
    key: 'facebook_ads',
    name: 'Facebook & Instagram Ads',
    shortName: 'Meta Ads',
    color: '#1877F2',
    bgLight: '#eff6ff',
    borderColor: '#bfdbfe',
    badgeBg: '#1877F2',
    icon: '📘',
  },
  tiktok_ads: {
    key: 'tiktok_ads',
    name: 'TikTok Ads',
    shortName: 'TikTok Ads',
    color: '#fe2c55',
    bgLight: '#fff1f2',
    borderColor: '#fecdd3',
    badgeBg: '#0f172a',
    icon: '🎵',
  },
  google_ads: {
    key: 'google_ads',
    name: 'Google Ads',
    shortName: 'Google Ads',
    color: '#ea4335',
    bgLight: '#fef2f2',
    borderColor: '#fecaca',
    badgeBg: '#ea4335',
    icon: '🔍',
  },
  organico: {
    key: 'organico',
    name: 'Orgânico (Busca & Redes)',
    shortName: 'Orgânico',
    color: '#059669',
    bgLight: '#ecfdf5',
    borderColor: '#a7f3d0',
    badgeBg: '#059669',
    icon: '🌱',
  },
  direto: {
    key: 'direto',
    name: 'Direto / Outros',
    shortName: 'Direto',
    color: '#64748b',
    bgLight: '#f8fafc',
    borderColor: '#e2e8f0',
    badgeBg: '#64748b',
    icon: '🔗',
  },
};

function readBrowserCookie(name) {
  if (typeof document === 'undefined') return null;
  try {
    const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : null;
  } catch (e) {
    return null;
  }
}

/**
 * Lê os parâmetros da URL atual e Referrer do navegador e identifica a plataforma.
 * Persiste no localStorage e sessionStorage para preservar a atribuição entre navegações internas.
 */
export function identifyTrafficSource() {
  if (typeof window === 'undefined') return { platform: 'direto' };

  try {
    const urlParams = new URLSearchParams(window.location.search);
    const utmSource = (urlParams.get('utm_source') || '').trim();
    const utmMedium = (urlParams.get('utm_medium') || '').trim();
    const utmCampaign = (urlParams.get('utm_campaign') || '').trim();
    const utmContent = (urlParams.get('utm_content') || '').trim();
    const utmTerm = (urlParams.get('utm_term') || '').trim();
    const fbclid = (urlParams.get('fbclid') || '').trim();
    const ttclid = (urlParams.get('ttclid') || '').trim();
    const gclid = (urlParams.get('gclid') || '').trim();
    const referrer = typeof document !== 'undefined' ? (document.referrer || '') : '';
    const userAgent = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';

    const hasNewTrackingParams = Boolean(
      utmSource || utmMedium || utmCampaign || fbclid || ttclid || gclid
    );

    // Recupera dados salvos anteriormente (se houver)
    let existing = null;
    try {
      const raw = localStorage.getItem(TRAFFIC_STORAGE_KEY) || sessionStorage.getItem(TRAFFIC_STORAGE_KEY);
      if (raw) existing = JSON.parse(raw);
    } catch (e) {}

    // Janela de atribuição paga de 30 dias (padrão de mercado para campanhas de anúncios)
    // Se o cliente já foi atraído por uma campanha paga (TikTok, Meta, Google),
    // acessos diretos, retornos via WhatsApp ou navegações internas NÃO devem apagar a atribuição original.
    const ATTRIBUTION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
    const isExistingPaid = Boolean(
      existing && (
        existing.platform === 'tiktok_ads' ||
        existing.platform === 'facebook_ads' ||
        existing.platform === 'google_ads' ||
        existing.ttclid ||
        existing.fbclid ||
        existing.gclid
      )
    );
    const existingCapturedTime = existing?.capturedAt ? new Date(existing.capturedAt).getTime() : 0;
    const isExistingPaidWithinWindow = isExistingPaid && (
      !existingCapturedTime || (Date.now() - existingCapturedTime) < ATTRIBUTION_WINDOW_MS
    );

    const srcLower = utmSource.toLowerCase();
    const medLower = utmMedium.toLowerCase();
    const campLower = utmCampaign.toLowerCase();
    const refLower = referrer.toLowerCase();
    const uaLower = userAgent.toLowerCase();

    // Identifica se há um clique novo e explícito em campanha paga diferente
    const hasExplicitNewPaidClick = Boolean(
      ttclid ||
      fbclid ||
      gclid ||
      /tiktok|bytedance|\btt\b|tt_/i.test(srcLower) ||
      /tiktok|bytedance|\btt\b|tt_/i.test(campLower) ||
      /facebook|meta|fb|instagram|ig_/i.test(srcLower) ||
      /facebook|instagram/i.test(campLower) ||
      /google|adwords|\bgads\b/i.test(srcLower) ||
      /google_ads|gads/i.test(campLower)
    );

    // Se o visitante já tem uma atribuição paga ativa nos últimos 30 dias e a nova visita
    // NÃO trouxe um novo clique pago explícito de outra campanha (ex: veio via link do WhatsApp,
    // clicou em "criar outra", digitou a URL ou voltou direto), preserva a campanha paga original!
    if (isExistingPaidWithinWindow && !hasExplicitNewPaidClick) {
      try {
        // Garante sincronização em ambas as storages (ex: abas novas)
        sessionStorage.setItem(TRAFFIC_STORAGE_KEY, JSON.stringify(existing));
      } catch (e) {}
      return existing;
    }

    // Se o visitante está navegando sem novos parâmetros de anúncio na URL, mantém o que já existia na sessão
    if (!hasNewTrackingParams && existing && existing.platform) {
      return existing;
    }

    // Regras de detecção de plataforma
    let platform = 'direto';

    // 1. TikTok Ads
    // Detecta por:
    // - ttclid (TikTok Click ID)
    // - UTMs (source, medium ou campaign com tiktok, bytedance, tt, etc.)
    // - Navegador interno do TikTok (WebView com TikTok, musical_ly, bytedance)
    // - Referrer de tiktok.com
    if (
      ttclid ||
      /tiktok|bytedance|\btt\b|tt_/i.test(srcLower) ||
      /tiktok|bytedance|\btt\b|tt_/i.test(medLower) ||
      /tiktok|bytedance|\btt\b|tt_/i.test(campLower) ||
      /tiktok|musical_ly|bytedance/i.test(uaLower) ||
      /tiktok\.com/i.test(refLower)
    ) {
      platform = 'tiktok_ads';
    }
    // 2. Facebook & Instagram Ads (Meta)
    else if (
      fbclid ||
      /facebook|meta|fb|instagram|ig_/i.test(srcLower) ||
      /facebook|instagram/i.test(campLower) ||
      ((medLower.includes('cpc') || medLower.includes('ads') || medLower.includes('paid')) &&
        (refLower.includes('facebook') || refLower.includes('instagram')))
    ) {
      platform = 'facebook_ads';
    }
    // 3. Google Ads
    else if (
      gclid ||
      (/google|adwords/i.test(srcLower) && /cpc|ads|paid/i.test(medLower)) ||
      /google_ads|gads/i.test(campLower)
    ) {
      platform = 'google_ads';
    }
    // 4. Busca Orgânica (Google, Bing, Yahoo, DuckDuckGo, Ecosia)
    else if (
      /google\.|bing\.|yahoo\.|duckduckgo\.|ecosia\./i.test(refLower) ||
      /organic|organico/i.test(medLower) ||
      /organico/i.test(srcLower)
    ) {
      platform = 'organico';
    }
    // 5. Social Orgânico (links vindos de redes sociais sem parâmetros de anúncios pagos)
    else if (
      /instagram\.com|facebook\.com|l\.instagram\.com|l\.facebook\.com|t\.co|twitter\.com|x\.com|whatsapp/i.test(refLower)
    ) {
      platform = 'organico';
    }
    // 6. Tráfego direto vs. Referência externa
    else if (!referrer || referrer.includes(window.location.hostname)) {
      platform = existing?.platform || 'direto';
    } else {
      platform = 'organico';
    }

    const fbp = readBrowserCookie('_fbp') || existing?.fbp || null;
    const fbc = readBrowserCookie('_fbc') || existing?.fbc || (fbclid ? `fb.1.${Math.floor(Date.now() / 1000)}.${fbclid}` : null);

    const trafficData = {
      platform,
      trafficSource: platform,
      utmSource: utmSource || (existing?.utmSource || null),
      utmMedium: utmMedium || (existing?.utmMedium || null),
      utmCampaign: utmCampaign || (existing?.utmCampaign || null),
      utmContent: utmContent || (existing?.utmContent || null),
      utmTerm: utmTerm || (existing?.utmTerm || null),
      fbclid: fbclid || (existing?.fbclid || null),
      ttclid: ttclid || (existing?.ttclid || null),
      gclid: gclid || (existing?.gclid || null),
      referrer: referrer || (existing?.referrer || null),
      userAgent: userAgent || (existing?.userAgent || null),
      fbp,
      fbc,
      capturedAt: new Date().toISOString(),
    };

    try {
      const serialized = JSON.stringify(trafficData);
      localStorage.setItem(TRAFFIC_STORAGE_KEY, serialized);
      sessionStorage.setItem(TRAFFIC_STORAGE_KEY, serialized);
    } catch (e) {}

    return trafficData;
  } catch (err) {
    console.warn('[trafficSource] Erro ao identificar origem do tráfego:', err?.message);
    return { platform: 'direto', trafficSource: 'direto' };
  }
}

/**
 * Retorna os dados de tráfego salvos na sessão/localStorage.
 */
export function getStoredTrafficSource() {
  if (typeof window === 'undefined') return { platform: 'direto', trafficSource: 'direto' };
  try {
    const raw = localStorage.getItem(TRAFFIC_STORAGE_KEY) || sessionStorage.getItem(TRAFFIC_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.platform) return parsed;
    }
  } catch (e) {}
  return identifyTrafficSource();
}

/**
 * Identifica a plataforma de um pedido específico.
 * Suporta herança multi-toque de atribuição através de `allOrders`:
 * - Se o pedido não veio com tracking próprio mas tem `parentOrderId`, herda do pai.
 * - Se o mesmo cliente (telefone/email) possui outro pedido de campanha paga (TikTok, Meta, Google), herda a campanha.
 * - Apenas classifica como 'direto' caso não haja nenhum vínculo com anúncios.
 * - Para pedidos anteriores (históricos) sem registro de tracking nem vínculo, atribui ao Facebook Ads
 *   conforme diretriz do administrador ("os anteriores é tudo facebook ads").
 */
export function getOrderPlatform(order, allOrders = []) {
  if (!order) return 'facebook_ads';
  const extras = (order.extras && typeof order.extras === 'object') ? order.extras : {};

  // 1. Click IDs inequívocos gravados no pedido (sempre têm precedência máxima)
  if (order.ttclid || extras.ttclid) return 'tiktok_ads';
  if (order.fbclid || extras.fbclid) return 'facebook_ads';
  if (order.gclid || extras.gclid) return 'google_ads';

  // 2. Parâmetros de campanha explícitos gravados no pedido ou nos extras
  const utmSource = String(order.utmSource || extras.utmSource || extras.utm_source || '').toLowerCase();
  const utmMedium = String(order.utmMedium || extras.utmMedium || extras.utm_medium || '').toLowerCase();
  const utmCampaign = String(order.utmCampaign || extras.utmCampaign || extras.utm_campaign || '').toLowerCase();
  const referrer = String(order.referrer || extras.referrer || '').toLowerCase();

  if (
    /tiktok|bytedance|\btt\b|tt_/i.test(utmSource) ||
    /tiktok|bytedance|\btt\b|tt_/i.test(utmMedium) ||
    /tiktok|bytedance|\btt\b|tt_/i.test(utmCampaign) ||
    /tiktok\.com/i.test(referrer)
  ) {
    return 'tiktok_ads';
  }
  if (
    /facebook|meta|\bfb\b|instagram|\big\b|ig_/i.test(utmSource) ||
    /facebook|instagram|nsmusic/i.test(utmCampaign)
  ) {
    return 'facebook_ads';
  }
  if (/google|adwords|\bgads\b/i.test(utmSource) || /google_ads|gads/i.test(utmCampaign)) {
    return 'google_ads';
  }
  if (/organico|organic/i.test(utmSource) || /organico|organic/i.test(utmMedium)) {
    return 'organico';
  }

  // 3. Campo explícito gravado no pedido (se for uma campanha paga confirmada)
  const rawSource = order.trafficSource || extras.trafficSource || order.platform || extras.platform;
  if (rawSource) {
    const s = String(rawSource).toLowerCase();
    if (s === 'tiktok_ads' || s === 'tiktok') return 'tiktok_ads';
    if (s === 'facebook_ads' || s === 'facebook' || s === 'meta_ads') return 'facebook_ads';
    if (s === 'google_ads' || s === 'google') return 'google_ads';
  }

  // 4. Herança de Atribuição (quando o pedido atual está como direto, organico ou sem fonte):
  // Se o cliente veio originalmente do TikTok (ou Meta/Google), gerou uma 1ª versão mas não gostou,
  // e depois gerou uma 2ª versão e pagou, essa venda pertence à campanha paga original!
  if (Array.isArray(allOrders) && allOrders.length > 0) {
    const { byId, byPhone, byEmail } = getPlatformIndexes(allOrders);

    // 4.1 Herança direta por parentOrderId / orderRef (busca O(1) via Map)
    const parentId = order.parentOrderId || extras.parentOrderId || order.orderRef || extras.orderRef;
    if (parentId) {
      const parent = byId.get(String(parentId));
      if (parent && parent !== order) {
        // Resolve a plataforma direta do pai (sem recursão em allOrders)
        const parentPlat = getOrderPlatform(parent);
        if (parentPlat === 'tiktok_ads' || parentPlat === 'facebook_ads' || parentPlat === 'google_ads') {
          return parentPlat;
        }
      }
    }

    // 4.2 Herança por cliente (mesmo telefone ou email - busca O(1) via Map)
    const phoneKey = getPhoneMatchKey(
      order.customerPhone || order.customer_phone || extras.customerPhone || extras.customer_phone
    );
    if (phoneKey && byPhone.has(phoneKey)) {
      return byPhone.get(phoneKey);
    }

    const email = String(
      order.customerEmail || order.customer_email || extras.customerEmail || extras.customer_email || ''
    ).trim().toLowerCase();
    if (email && byEmail.has(email)) {
      return byEmail.get(email);
    }
  }

  // 5. Se o rawSource for organico ou direto explícito e não tiver nenhum vínculo com campanhas pagas
  if (rawSource) {
    const s = String(rawSource).toLowerCase();
    if (s === 'organico' || s === 'organic') return 'organico';
    if (s === 'direto' || s === 'direct') return 'direto';
  }

  // 6. Pedidos anteriores à implementação de rastreamento (sem tracking e sem vínculo):
  // Diretriz do administrador: todo o histórico anterior operava sob campanhas do Facebook Ads.
  return 'facebook_ads';
}

/**
 * Retorna true se o pedido foi originado no Facebook/Instagram Ads.
 * Suporta verificação de herança quando `allOrders` é fornecido.
 */
export function isOrderFromMeta(order, allOrders = []) {
  if (!order) return false;
  const extras = (order.extras && typeof order.extras === 'object') ? order.extras : {};

  // Se tiver identificador claro de TikTok ou Google, NUNCA é Meta
  if (order.ttclid || extras.ttclid || order.gclid || extras.gclid) return false;

  const utmSource = String(order.utmSource || extras.utmSource || extras.utm_source || '').toLowerCase();
  const utmCampaign = String(order.utmCampaign || extras.utmCampaign || extras.utm_campaign || '').toLowerCase();
  const referrer = String(order.referrer || extras.referrer || '').toLowerCase();

  if (/tiktok|bytedance|\btt\b|tt_/i.test(utmSource) || /tiktok|bytedance/i.test(utmCampaign) || /tiktok\.com/i.test(referrer)) return false;
  if (/google|adwords|\bgads\b/i.test(utmSource) || /google_ads|gads/i.test(utmCampaign)) return false;

  // Se tiver fbclid inequívoco
  if (order.fbclid || extras.fbclid) return true;

  // Se tiver UTMs de Meta
  if (
    /facebook|meta|\bfb\b|instagram|\big\b|ig_/i.test(utmSource) ||
    /facebook|instagram|nsmusic/i.test(utmCampaign)
  ) {
    return true;
  }

  // Se tiver trafficSource explícito de Facebook
  const rawSource = String(order.trafficSource || extras.trafficSource || order.platform || extras.platform || '').toLowerCase();
  if (rawSource === 'facebook_ads' || rawSource === 'facebook' || rawSource === 'meta_ads') {
    return true;
  }

  // Se houver allOrders e o pedido não tiver identificador direto, checa herança
  if (Array.isArray(allOrders) && allOrders.length > 0) {
    return getOrderPlatform(order, allOrders) === 'facebook_ads';
  }

  return false;
}

/**
 * Retorna true se o pedido foi originado pelo TikTok Ads.
 * Suporta verificação de herança quando `allOrders` é fornecido.
 */
export function isOrderFromTikTok(order, allOrders = []) {
  if (!order) return false;
  const extras = (order.extras && typeof order.extras === 'object') ? order.extras : {};

  if (order.ttclid || extras.ttclid) return true;
  if (order.fbclid || extras.fbclid || order.gclid || extras.gclid) return false;

  const utmSource = String(order.utmSource || extras.utmSource || extras.utm_source || '').toLowerCase();
  const utmMedium = String(order.utmMedium || extras.utmMedium || extras.utm_medium || '').toLowerCase();
  const utmCampaign = String(order.utmCampaign || extras.utmCampaign || extras.utm_campaign || '').toLowerCase();
  const referrer = String(order.referrer || extras.referrer || '').toLowerCase();

  if (
    /tiktok|bytedance|\btt\b|tt_/i.test(utmSource) ||
    /tiktok|bytedance|\btt\b|tt_/i.test(utmMedium) ||
    /tiktok|bytedance|\btt\b|tt_/i.test(utmCampaign) ||
    /tiktok\.com/i.test(referrer)
  ) {
    return true;
  }

  const rawSource = String(order.trafficSource || extras.trafficSource || order.platform || extras.platform || '').toLowerCase();
  if (rawSource === 'tiktok_ads' || rawSource === 'tiktok') {
    return true;
  }

  // Se houver allOrders e o pedido não tiver identificador direto, checa herança
  if (Array.isArray(allOrders) && allOrders.length > 0) {
    return getOrderPlatform(order, allOrders) === 'tiktok_ads';
  }

  return false;
}

/**
 * Verifica se uma data ISO/objeto corresponde ao dia e mês filtrados.
 */
export function dataCorrespondeAoDia(dataVal, diaFiltro, mesReferencia) {
  if (!dataVal || diaFiltro === null || diaFiltro === undefined || diaFiltro === '' || diaFiltro === 'todos') {
    return true;
  }
  const d = typeof dataVal?.toDate === 'function' ? dataVal.toDate() : new Date(dataVal);
  if (Number.isNaN(d.getTime())) return false;

  const diaEsperado = Number(diaFiltro);
  if (!Number.isFinite(diaEsperado)) return false;

  if (d.getDate() !== diaEsperado) return false;

  if (mesReferencia && typeof mesReferencia === 'string') {
    const [anoStr, mesStr] = mesReferencia.split('-');
    const anoEsp = Number(anoStr);
    const mesEsp = Number(mesStr);
    if (Number.isFinite(anoEsp) && d.getFullYear() !== anoEsp) return false;
    if (Number.isFinite(mesEsp) && (d.getMonth() + 1) !== mesEsp) return false;
  }

  return true;
}

/**
 * Identifica se um pedido é cortesia, bônus ou 2ª geração gratuita.
 * Conforme regra de negócio mandatória: pedidos bônus NÃO devem aparecer na tabela de pedidos
 * nem no funil de produção/abandono, constando exclusivamente na contagem de gerações e custos de API.
 */
export function isBonusOrder(o) {
  if (!o) return false;
  return Boolean(
    o.isSecondGeneration ||
    o.origem === 'segunda_geracao' ||
    o.origem === 'segunda_musica' ||
    o.paidSku === 'segunda_geracao_bonus' ||
    o.extras?.isSecondGeneration ||
    o.extras?.origem === 'segunda_geracao' ||
    o.extras?.origem === 'segunda_musica' ||
    o.extras?.paidSku === 'segunda_geracao_bonus' ||
    (o.parentOrderId && (o.paidAmount === 0 || Number(o.paidAmount) === 0 || !o.paidAmount))
  );
}

/**
 * Calcula o faturamento real pago de um pedido individual (música + add-ons avulsos).
 * Permite filtrar por dia específico caso informado.
 */
export function calcularFaturamentoPedido(o, diaFiltro = null, mesReferencia = null) {
  if (!o) return 0;
  let total = 0;

  const bonus = isBonusOrder(o);

  const musicaPaga = o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO';
  if (musicaPaga && !bonus && dataCorrespondeAoDia(o.paidAt || o.createdAt, diaFiltro, mesReferencia)) {
    let valor = 9.99;
    if (o.paidAmount !== null && o.paidAmount !== undefined && o.paidAmount !== '') {
      const v = Number(o.paidAmount);
      if (Number.isFinite(v) && v >= 0) valor = v;
    } else {
      const porSku = getPriceForSku(o.paymentIntentSku);
      if (porSku !== null && o.paymentIntentSku !== 'impacto') valor = porSku;
    }

    if (isStripePayment(o)) {
      valor = Math.max(0, valor - calculateStripeFee(valor));
    }
    total += valor;
  }

  // Add-ons comprados SEPARADAMENTE (com id de transação próprio para não duplicar combo)
  if (o.videoPaymentId && (o.hasVideoAccess || o.videoAddonPaid)) {
    if (dataCorrespondeAoDia(o.videoPaidAt || o.paidAt || o.createdAt, diaFiltro, mesReferencia)) {
      const v = Number(o.videoPaidAmount);
      let valor = (Number.isFinite(v) && v > 0) ? v : 6.90;
      if (isStripePayment(o.videoPaymentId)) {
        valor = Math.max(0, valor - calculateStripeFee(valor));
      }
      total += valor;
    }
  }
  if (o.cartaPaymentId && (o.hasCartaAccess || o.cartaAddonPaid)) {
    if (dataCorrespondeAoDia(o.cartaPaidAt || o.paidAt || o.createdAt, diaFiltro, mesReferencia)) {
      const v = Number(o.cartaPaidAmount);
      let valor = (Number.isFinite(v) && v > 0) ? v : (getPriceForSku('carta_addon') || 3.99);
      if (isStripePayment(o.cartaPaymentId)) {
        valor = Math.max(0, valor - calculateStripeFee(valor));
      }
      total += valor;
    }
  }
  if (o.retrospectivaPaymentId && (o.hasRetrospectivaAccess || o.retrospectivaAddonPaid)) {
    if (dataCorrespondeAoDia(o.retrospectivaPaidAt || o.paidAt || o.createdAt, diaFiltro, mesReferencia)) {
      const v = Number(o.retrospectivaPaidAmount);
      let valor = (Number.isFinite(v) && v > 0) ? v : (getPriceForSku('retrospectiva_addon') || 9.99);
      if (isStripePayment(o.retrospectivaPaymentId)) {
        valor = Math.max(0, valor - calculateStripeFee(valor));
      }
      total += valor;
    }
  }
  if (o.playbackPaymentId && (o.hasPlaybackAccess || o.playbackAddonPaid)) {
    if (dataCorrespondeAoDia(o.playbackPaidAt || o.paidAt || o.createdAt, diaFiltro, mesReferencia)) {
      const v = Number(o.playbackPaidAmount);
      let valor = (Number.isFinite(v) && v > 0) ? v : (getPriceForSku('playback_addon') || 4.99);
      if (isStripePayment(o.playbackPaymentId)) {
        valor = Math.max(0, valor - calculateStripeFee(valor));
      }
      total += valor;
    }
  }
  if (o.karaokePaymentId && (o.hasKaraokeAccess || o.karaokeAddonPaid)) {
    if (dataCorrespondeAoDia(o.karaokePaidAt || o.paidAt || o.createdAt, diaFiltro, mesReferencia)) {
      const v = Number(o.karaokePaidAmount);
      let valor = (Number.isFinite(v) && v > 0) ? v : (getPriceForSku('karaoke_addon') || 9.90);
      if (isStripePayment(o.karaokePaymentId)) {
        valor = Math.max(0, valor - calculateStripeFee(valor));
      }
      total += valor;
    }
  }

  return Math.round(total * 100) / 100;
}

/**
 * Agrupa pedidos por plataforma e calcula faturamento, conversões e ticket médio.
 * Suporta filtro por dia específico (diaFiltro: número 1..31 ou 'todos'/null).
 */
export function calcularMetricasPorPlataforma(pedidos = [], diaFiltro = null, mesReferencia = null) {
  // Valor guardado, não o custo real: quem lê converte pelo dólar do dia (src/lib/dolarCartao.js).
  const KIE_COST_PER_GENERATION = KIE_VALOR_GUARDADO;
  const WHATSAPP_COST_PER_MSG = 0.035; // modelos de UTILIDADE (música pronta, pagamento confirmado)
  // Modelos de MARKETING (recuperação do PIX abandonado): R$ 0,30 por mensagem, informado pelo dono
  // em 21/11/2026. Antes a recuperação não entrava nas despesas e o lucro do dia aparecia maior.
  const WHATSAPP_COST_MARKETING = 0.30;

  const metricas = {
    facebook_ads: { ...PLATFORMS.facebook_ads, pedidosCriados: 0, musicasGeradas: 0, pedidosPagos: 0, faturamento: 0, geracoesKie: 0, gastoKie: 0, mensagensWhatsApp: 0, gastoWhatsApp: 0 },
    tiktok_ads: { ...PLATFORMS.tiktok_ads, pedidosCriados: 0, musicasGeradas: 0, pedidosPagos: 0, faturamento: 0, geracoesKie: 0, gastoKie: 0, mensagensWhatsApp: 0, gastoWhatsApp: 0 },
    google_ads: { ...PLATFORMS.google_ads, pedidosCriados: 0, musicasGeradas: 0, pedidosPagos: 0, faturamento: 0, geracoesKie: 0, gastoKie: 0, mensagensWhatsApp: 0, gastoWhatsApp: 0 },
    organico: { ...PLATFORMS.organico, pedidosCriados: 0, musicasGeradas: 0, pedidosPagos: 0, faturamento: 0, geracoesKie: 0, gastoKie: 0, mensagensWhatsApp: 0, gastoWhatsApp: 0 },
    direto: { ...PLATFORMS.direto, pedidosCriados: 0, musicasGeradas: 0, pedidosPagos: 0, faturamento: 0, geracoesKie: 0, gastoKie: 0, mensagensWhatsApp: 0, gastoWhatsApp: 0 },
  };

  let faturamentoTotalGeral = 0;
  let pedidosPagosTotalGeral = 0;
  let pedidosCriadosTotalGeral = 0;
  let musicasGeradasTotalGeral = 0;
  let geracoesKieTotalGeral = 0;
  let gastoKieTotalGeral = 0;
  let mensagensWhatsAppTotalGeral = 0;
  let gastoWhatsAppTotalGeral = 0;

  const temFiltroDia = diaFiltro !== null && diaFiltro !== undefined && diaFiltro !== '' && diaFiltro !== 'todos';

  for (const o of pedidos) {
    const bonus = isBonusOrder(o);

    const platKey = getOrderPlatform(o, pedidos);
    const target = metricas[platKey] || metricas.direto;

    // Pedidos criados no período
    const criadoNoPeriodo = temFiltroDia ? dataCorrespondeAoDia(o.createdAt, diaFiltro, mesReferencia) : true;
    if (criadoNoPeriodo) {
      if (!bonus) {
        target.pedidosCriados += 1;
        pedidosCriadosTotalGeral += 1;

        if (hasMusicaGerada(o)) {
          target.musicasGeradas += 1;
          musicasGeradasTotalGeral += 1;
        }
      }

      // Custo com Kie.ai (IA) - conta inclusive gerações bônus/cortesias conforme regra de negócio
      const countGens = Number(o.sunoGenerationCount) || (o.sunoRequestedAt ? 1 : 0);
      const isKie = o.sunoProvider !== 'suno_local';
      if (isKie && countGens > 0) {
        target.geracoesKie += countGens;
        geracoesKieTotalGeral += countGens;
        const custoGens = countGens * KIE_COST_PER_GENERATION;
        target.gastoKie += custoGens;
        gastoKieTotalGeral += custoGens;
      }

      // Mensagens WhatsApp enviadas na criação/prévia pronta
      if (o.readyTemplateSent || (o.whatsappSent && !o.paymentWhatsappSent)) {
        target.mensagensWhatsApp += 1;
        mensagensWhatsAppTotalGeral += 1;
        target.gastoWhatsApp += WHATSAPP_COST_PER_MSG;
        gastoWhatsAppTotalGeral += WHATSAPP_COST_PER_MSG;
      }

      // Mensagem de recuperação do PIX abandonado (marketing)
      if (o.recuperacaoWhatsappSent) {
        target.mensagensWhatsApp += 1;
        mensagensWhatsAppTotalGeral += 1;
        target.gastoWhatsApp += WHATSAPP_COST_MARKETING;
        gastoWhatsAppTotalGeral += WHATSAPP_COST_MARKETING;
      }
    }

    // Faturamento e pedidos pagos no período
    const valor = calcularFaturamentoPedido(o, diaFiltro, mesReferencia);
    if (valor > 0) {
      target.pedidosPagos += 1;
      target.faturamento += valor;

      pedidosPagosTotalGeral += 1;
      faturamentoTotalGeral += valor;

      // Mensagem WhatsApp de entrega (após confirmação do pagamento)
      if (o.paymentWhatsappSent) {
        target.mensagensWhatsApp += 1;
        mensagensWhatsAppTotalGeral += 1;
        target.gastoWhatsApp += WHATSAPP_COST_PER_MSG;
        gastoWhatsAppTotalGeral += WHATSAPP_COST_PER_MSG;
      }
    }
  }

  // Arredondamentos de segurança
  gastoKieTotalGeral = Math.round(gastoKieTotalGeral * 100) / 100;
  gastoWhatsAppTotalGeral = Math.round(gastoWhatsAppTotalGeral * 100) / 100;

  // Calcula taxas e tickets médios
  // O percentual de conversão é calculado sobre os pedidos com músicas geradas (não de meros acessos/etapas)
  const plataformasArray = Object.values(metricas).map((m) => {
    const baseConversao = m.musicasGeradas > 0 ? m.musicasGeradas : (m.pedidosPagos > 0 ? m.pedidosPagos : 0);
    const conversao = baseConversao > 0 ? (m.pedidosPagos / baseConversao) * 100 : 0;
    const ticketMedio = m.pedidosPagos > 0 ? m.faturamento / m.pedidosPagos : 0;
    const percFaturamento = faturamentoTotalGeral > 0 ? (m.faturamento / faturamentoTotalGeral) * 100 : 0;

    return {
      ...m,
      gastoKie: Math.round(m.gastoKie * 100) / 100,
      gastoWhatsApp: Math.round(m.gastoWhatsApp * 100) / 100,
      conversao: Math.round(conversao * 10) / 10,
      ticketMedio: Math.round(ticketMedio * 100) / 100,
      percFaturamento: Math.round(percFaturamento * 10) / 10,
    };
  });

  return {
    plataformas: plataformasArray,
    totais: {
      faturamento: faturamentoTotalGeral,
      pedidosPagos: pedidosPagosTotalGeral,
      pedidosCriados: pedidosCriadosTotalGeral,
      musicasGeradas: musicasGeradasTotalGeral,
      geracoesKie: geracoesKieTotalGeral,
      gastoKie: gastoKieTotalGeral,
      mensagensWhatsApp: mensagensWhatsAppTotalGeral,
      gastoWhatsApp: gastoWhatsAppTotalGeral,
      conversaoGeral: musicasGeradasTotalGeral > 0
        ? Math.round((pedidosPagosTotalGeral / musicasGeradasTotalGeral) * 1000) / 10
        : (pedidosPagosTotalGeral > 0 ? 100 : 0),
      ticketMedioGeral: pedidosPagosTotalGeral > 0 ? Math.round((faturamentoTotalGeral / pedidosPagosTotalGeral) * 100) / 100 : 0,
    },
  };
}
