'use client';

import { termoDeBusca } from '@/lib/numeroDoPedido';
import React, { useState, useEffect, useMemo } from 'react';
import RegerarFalhas from '@/components/admin/RegerarFalhas';
import AjustesParados from '@/components/admin/AjustesParados';
import { useRouter } from 'next/navigation';
import { auth, onAuthStateChanged, signOut } from '@/lib/authClient';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from '@/lib/configSite';
import { getPriceForSku } from '@/lib/pricing';
import { formatBrl } from '@/lib/deliveryPackages';
import { buildSunoPayload } from '@/lib/sunoPayload';
import FaturamentoCards from '@/components/FaturamentoCards';
import LimitesCota from '@/components/admin/LimitesCota';
import KieCreditsBadge from '@/components/admin/KieCreditsBadge';
import UnificallyCreditsBadge from '@/components/admin/UnificallyCreditsBadge';
import WhatsAppUsageBadge from '@/components/admin/WhatsAppUsageBadge';
import PedidoCardMobile from '@/components/admin/PedidoCardMobile';
import PlatformIcon from '@/components/admin/PlatformIcon';
import { getOrderPlatform, PLATFORMS, isBonusOrder } from '@/lib/trafficSource';
import { formatToWhatsAppNumber } from '@/lib/whatsappTemplates';
import { hasPreviewTrackingData } from '@/lib/previewTracking';
import Link from 'next/link';
import Image from 'next/image';
import TabelaTimbresClientes from '@/components/admin/TabelaTimbresClientes';
import AbaFinanceiro from '@/components/admin/AbaFinanceiro';
import AbaRemixCover from '@/components/admin/AbaRemixCover';
import AbaContas from '@/components/admin/AbaContas';
import AbaAtendimentos from '@/components/admin/AbaAtendimentos';
import AbandonedPixRecoveryPanel from '@/components/admin/AbandonedPixRecoveryPanel';
import FunilStatusCards from '@/components/admin/FunilStatusCards';
import { hasOrderGeneratedPix } from '@/lib/pixCheckout';
import { isStripePayment, calculateStripeFee, calculateStripeNet, getPayoutStatus } from '@/lib/paymentFees';
import { isUSOrder } from '@/lib/country';
import { Search, RefreshCw, LogOut, Trash2, Package, Wallet, MessageCircle, BarChart3, Megaphone, Bot, UserRound, SearchCheck, Mic, SlidersHorizontal, Mail, Gauge, Settings, MoreHorizontal, Globe, MessagesSquare, Receipt } from 'lucide-react';

const getSavedAdminFilter = (key, fallback) => {
  if (typeof window === 'undefined') return fallback;
  try {
    const val = sessionStorage.getItem(`ns_admin_${key}`);
    return val !== null ? JSON.parse(val) : fallback;
  } catch (e) {
    return fallback;
  }
};

// Cache rápido em memória (SPA) e no sessionStorage para carregar instantaneamente ao voltar de um pedido
let inMemoryOrdersCache = {
  key: '',
  orders: null,
  timestamp: 0,
};

const getCachedOrders = (cacheKey) => {
  if (typeof window === 'undefined') return null;
  // 1. Memória rápida do módulo (0ms na navegação SPA do Next.js)
  if (inMemoryOrdersCache.orders && inMemoryOrdersCache.key === cacheKey) {
    return inMemoryOrdersCache.orders;
  }
  // 2. Fallback para sessionStorage
  try {
    const raw = sessionStorage.getItem('ns_admin_cached_orders');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.key === cacheKey && Array.isArray(parsed.orders)) {
        inMemoryOrdersCache = parsed;
        return parsed.orders;
      }
    }
  } catch (e) {}
  return null;
};

const setCachedOrders = (cacheKey, orders) => {
  if (typeof window === 'undefined') return;
  inMemoryOrdersCache = {
    key: cacheKey,
    orders,
    timestamp: Date.now(),
  };
  try {
    sessionStorage.setItem('ns_admin_cached_orders', JSON.stringify({
      key: cacheKey,
      orders,
      timestamp: Date.now(),
    }));
  } catch (e) {}
};

export default function AdminDashboard() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Helpers de data local (fuso do navegador / Brasil)
  const todayLocalStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const yesterdayLocalStr = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const daysAgoLocalStr = (days) => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const firstDayOfMonthLocalStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  };

  const [countryFilter, setCountryFilter] = useState(() => getSavedAdminFilter('countryFilter', 'ALL')); // 'ALL', 'BR', 'US'
  const [filter, setFilter] = useState(() => getSavedAdminFilter('filter', 'ALL')); // 'ALL', 'NEW', 'PRODUCTION', 'FINISHED'
  const [purchaseTypeTab, setPurchaseTypeTab] = useState(() => getSavedAdminFilter('purchaseTypeTab', 'ALL')); // 'ALL', 'MUSIC', 'VIDEO'
  const [dateFrom, setDateFrom] = useState(() => getSavedAdminFilter('dateFrom', todayLocalStr()));
  const [dateTo, setDateTo] = useState(() => getSavedAdminFilter('dateTo', todayLocalStr()));
  const [searchQuery, setSearchQuery] = useState(() => getSavedAdminFilter('searchQuery', ''));
  const [debouncedSearch, setDebouncedSearch] = useState(() => getSavedAdminFilter('searchQuery', ''));
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery), 350);
    return () => clearTimeout(t);
  }, [searchQuery]);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState(() => getSavedAdminFilter('paymentStatusFilter', 'ALL'));
  const [productionStatusFilter, setProductionStatusFilter] = useState(() => getSavedAdminFilter('productionStatusFilter', 'ALL'));
  const [providerFilter, setProviderFilter] = useState(() => getSavedAdminFilter('providerFilter', 'ALL'));
  const [generationTypeFilter, setGenerationTypeFilter] = useState(() => getSavedAdminFilter('generationTypeFilter', 'MAIN')); // 'MAIN' | 'BONUS' | 'ALL'
  const [sortBy, setSortBy] = useState(() => getSavedAdminFilter('sortBy', 'createdAt_desc')); // 'createdAt_desc'|'createdAt_asc'|'paidAt_desc'|'paidAt_asc'

  // Paginação — 500 pedidos de uma vez (com letra e extras) pesavam vários MB e a tela não abria.
  const PAGE_SIZE = 100;
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [erroPedidos, setErroPedidos] = useState('');
  const [resumo, setResumo] = useState(null); // números do período somados no banco
  const [loadAll, setLoadAll] = useState(false);

  // Helper de chave de cache
  const buildCacheKey = () => [dateFrom, dateTo, debouncedSearch, generationTypeFilter, paymentStatusFilter, productionStatusFilter,
    providerFilter, filter, purchaseTypeTab, countryFilter, sortBy, pageSize, loadAll].join('_');

  // Inicializa com cache se disponível (carregamento instantâneo em 0ms ao voltar do pedido)
  const [orders, setOrders] = useState(() => {
    const cached = getCachedOrders(buildCacheKey());
    return Array.isArray(cached) ? cached : [];
  });
  const [loadingOrders, setLoadingOrders] = useState(() => {
    const cached = getCachedOrders(buildCacheKey());
    return !Array.isArray(cached);
  });

  // Controle de auto-atualização em tempo real e renovação de token
  const [maisFiltros, setMaisFiltros] = useState(false);
  const [maisAberto, setMaisAberto] = useState(false);
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const [lastRefreshedAt, setLastRefreshedAt] = useState(() => new Date());
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Linhas da tabela com o detalhamento de produtos (Valor) expandido — ver getOrderProductBreakdown.
  const [expandedValueRows, setExpandedValueRows] = useState(() => new Set());
  const toggleValueExpanded = (orderId) => {
    setExpandedValueRows((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId); else next.add(orderId);
      return next;
    });
  };

  // Controle Master do Agente de IA do WhatsApp
  const [agentEnabled, setAgentEnabled] = useState(true);
  const [togglingAgent, setTogglingAgent] = useState(false);

  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  
  // Exclusão em massa
  const [selectedOrderIds, setSelectedOrderIds] = useState([]);
  const [deletingOrders, setDeletingOrders] = useState(false);

  // 'ORDERS' | 'CONTAS' | 'STUCK' | 'LIMITES' | 'AJUSTES' | 'FINANCEIRO' | 'TIMBRES' | 'REMIX'
  const [activeTab, setActiveTab] = useState(() => getSavedAdminFilter('activeTab', 'ORDERS'));
  const [remixOrderId, setRemixOrderId] = useState('');

  // Lê tab e orderId da URL caso venha de um link direto (ex: /admin?tab=REMIX&orderId=xyz)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const sp = new URLSearchParams(window.location.search);
      const tabParam = sp.get('tab');
      const orderIdParam = sp.get('orderId');
      if (tabParam && tabParam.toUpperCase() === 'REMIX') {
        setActiveTab('REMIX');
      }
      if (orderIdParam) {
        setRemixOrderId(orderIdParam);
      }
    } catch (e) {}
  }, []);

  // Salva os filtros no sessionStorage para preservá-los ao navegar para um pedido e voltar
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.setItem('ns_admin_countryFilter', JSON.stringify(countryFilter));
      sessionStorage.setItem('ns_admin_filter', JSON.stringify(filter));
      sessionStorage.setItem('ns_admin_purchaseTypeTab', JSON.stringify(purchaseTypeTab));
      sessionStorage.setItem('ns_admin_dateFrom', JSON.stringify(dateFrom));
      sessionStorage.setItem('ns_admin_dateTo', JSON.stringify(dateTo));
      sessionStorage.setItem('ns_admin_searchQuery', JSON.stringify(searchQuery));
      sessionStorage.setItem('ns_admin_paymentStatusFilter', JSON.stringify(paymentStatusFilter));
      sessionStorage.setItem('ns_admin_productionStatusFilter', JSON.stringify(productionStatusFilter));
      sessionStorage.setItem('ns_admin_providerFilter', JSON.stringify(providerFilter));
      sessionStorage.setItem('ns_admin_generationTypeFilter', JSON.stringify(generationTypeFilter));
      sessionStorage.setItem('ns_admin_sortBy', JSON.stringify(sortBy));
      sessionStorage.setItem('ns_admin_activeTab', JSON.stringify(activeTab));
    } catch (e) {}
  }, [countryFilter, filter, purchaseTypeTab, dateFrom, dateTo, searchQuery, paymentStatusFilter, productionStatusFilter, providerFilter, generationTypeFilter, sortBy, activeTab]);

  // Número de WhatsApp do suporte, editável aqui em vez de hardcoded no código (pedido 21/09/2026:
  // o número principal foi suspenso e o dono vai alternar de volta em dois dias — trocar isso não
  // pode exigir deploy). Ver src/lib/configSite.js.
  // Diagnóstico do webhook da Efí — a via instantânea de confirmação de pagamento. Ver
  // src/app/api/admin/efi-webhook/route.js.

  const [numeroSuporte, setNumeroSuporte] = useState('');
  const [salvandoNumero, setSalvandoNumero] = useState(false);
  const [msgNumero, setMsgNumero] = useState('');

  // null = ainda não leu do banco. Antes começava em 'unifically': com o banco lento a leitura falhava
  // e o painel mostrava Unifically como principal mesmo com a Kie salva (03/12/2026).
  const [sunoPrimaryProvider, setSunoPrimaryProvider] = useState(null);
  const [salvandoProvider, setSalvandoProvider] = useState(false);
  const [msgProvider, setMsgProvider] = useState('');
  const [efiPrimaryAccount, setEfiPrimaryAccount] = useState('primary');
  const [efiFallbackConfigured, setEfiFallbackConfigured] = useState(false);
  const [salvandoEfiAccount, setSalvandoEfiAccount] = useState(false);
  const [msgEfiAccount, setMsgEfiAccount] = useState('');
  const [sunoWorkerHeartbeat, setSunoWorkerHeartbeat] = useState(null);

  const isWorkerOnline = useMemo(() => {
    if (!sunoWorkerHeartbeat?.timestamp) return false;
    const diffMs = Date.now() - new Date(sunoWorkerHeartbeat.timestamp).getTime();
    return diffMs < 90000;
  }, [sunoWorkerHeartbeat]);

  const [testandoRobo, setTestandoRobo] = useState(false);
  const [testeRoboStatus, setTesteRoboStatus] = useState('');
  const [testeRoboAudioUrl, setTesteRoboAudioUrl] = useState(null);

  const [contingencyMode, setContingencyMode] = useState(false);
  const [salvandoContingencia, setSalvandoContingencia] = useState(false);
  const [msgContingencia, setMsgContingencia] = useState('');

  // Reprocessamento de pedidos travados antes da Suno (letra pronta mas geração nunca confirmada).
  // Varredura de conferência de pagamentos (pedido 20/09/2026) — ver handleAuditPayments.
  const [auditing, setAuditing] = useState(false);
  const [auditResult, setAuditResult] = useState(null);
  const [auditDias, setAuditDias] = useState(7);
  const [auditSoCopiaram, setAuditSoCopiaram] = useState(false);

  // Reenvio manual do WhatsApp "música pronta" (incidente 14-19/08/2026 — ver src/lib/db.js:notifyMusicReady).

  const router = useRouter();

  useEffect(() => {
    const timeout = setTimeout(() => {
      if (!auth.currentUser || auth.currentUser.email !== 'narcisofelizardo@gmail.com') {
        router.push('/admin/login');
      }
    }, 1500);

    const unsubscribe = onAuthStateChanged(auth, (authUser) => {
      clearTimeout(timeout);
      if (!authUser || authUser.email !== 'narcisofelizardo@gmail.com') {
        router.push('/admin/login');
      } else {
        setUser(authUser);
        setCheckingAuth(false);
      }
    }, (error) => {
      clearTimeout(timeout);
      router.push('/admin/login');
    });

    return () => {
      clearTimeout(timeout);
      unsubscribe();
    };
  }, [router]);

  // O <input type="date"> devolve "AAAA-MM-DD" no calendário LOCAL do navegador (fuso do Brasil,
  // UTC-3), mas createdAt é gravado sempre em UTC (new Date().toISOString(), convenção do projeto —
  // ver CLAUDE.md). Comparar a string bruta do input contra createdAt tratava "AAAA-MM-DD" como se
  // já fosse meia-noite UTC — 3 horas ANTES da meia-noite local de verdade. Resultado: filtrar "dia
  // 12" incluía pedidos feitos às 21h do dia 11 no horário do Brasil. `new Date("...T00:00:00")` sem
  // sufixo de fuso é interpretado como horário LOCAL pelo motor JS — é isso que corrige o deslocamento.
  const localDayStartIso = (dateStr) => (dateStr ? new Date(`${dateStr}T00:00:00`).toISOString() : null);
  const localDayEndIso = (dateStr) => (dateStr ? new Date(`${dateStr}T23:59:59.999`).toISOString() : null);

  // Load orders — consulta via API Edge (Supabase PostgREST) com auto-renovação de sessão
  useEffect(() => {
    if (!user) return;

    let cancelado = false;

    let tentativa = 0;
    let proximaTentativa = null;

    const carregar = async () => {
      const currentCacheKey = buildCacheKey();
      const cached = getCachedOrders(currentCacheKey);

      if (!cached || cached.length === 0) {
        if (orders.length === 0) {
          setLoadingOrders(true);
        } else {
          setIsRefreshing(true);
        }
      } else {
        setIsRefreshing(true);
      }

      try {
        let token = await auth.currentUser?.getIdToken();
        if (token) {
          const params = new URLSearchParams();
          if (debouncedSearch && debouncedSearch.trim().length >= 2) {
            params.set('search', debouncedSearch.trim());
          } else {
            if (dateFrom) params.set('dateFrom', dateFrom);
            if (dateTo) params.set('dateTo', dateTo);
          }
          params.set('painel', '1');
          params.set('paymentStatus', paymentStatusFilter);
          params.set('productionStatus', productionStatusFilter);
          params.set('provedor', providerFilter);
          params.set('aba', filter);
          params.set('tipo', purchaseTypeTab);
          params.set('pais', countryFilter);
          params.set('ordem', sortBy);
          params.set('generationType', generationTypeFilter);
          params.set('limit', String(loadAll ? 1000 : pageSize));

          let res = await fetch(`/api/admin/orders?${params.toString()}`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(30000)
          });

          // Se a sessão expirou (401), força renovação automática do token e repete
          if (res.status === 401) {
            const freshToken = await auth.currentUser?.getIdToken(true);
            if (freshToken && freshToken !== token) {
              token = freshToken;
              res = await fetch(`/api/admin/orders?${params.toString()}`, {
                headers: { Authorization: `Bearer ${freshToken}` }
              });
            } else if (!auth.currentUser) {
              console.warn('[Admin] Sessão expirada definitivamente. Redirecionando para login...');
              await signOut(auth);
              router.push('/admin/login');
              return;
            }
          }

          if (res.ok) {
            const json = await res.json();
            if (json?.ok && Array.isArray(json.orders)) {
              if (cancelado) return;
              const resultOrders = json.orders;
              setHasMoreOrders(!loadAll && pageSize < 1000 && Boolean(json.temMais));
              setOrders(resultOrders);
              setCachedOrders(currentCacheKey, resultOrders);
              setLastRefreshedAt(new Date());
              setLoadingOrders(false);
              setIsRefreshing(false);
              setLoadingMore(false);
              setErroPedidos('');
              return;
            }
          }
        }
      } catch (err) {
        console.warn('[admin] Falha na busca de pedidos:', err.message);
      }

      if (!cancelado) {
        // Falhou: tenta sozinho mais 3 vezes antes de parar.
        tentativa += 1;
        const vaiTentar = tentativa <= 3;
        setErroPedidos(vaiTentar ? 'O servidor está lento. Tentando de novo…' : 'Não consegui carregar os pedidos agora.');
        if (vaiTentar) {
          proximaTentativa = setTimeout(carregar, tentativa * 3000);
          return;
        }
        setLoadingOrders(false);
        setIsRefreshing(false);
        setLoadingMore(false);
      }
    };

    carregar();

    return () => {
      cancelado = true;
      clearTimeout(proximaTentativa);
    };
  }, [user, loadAll, pageSize, dateFrom, dateTo, debouncedSearch, generationTypeFilter, paymentStatusFilter, productionStatusFilter, providerFilter, filter, purchaseTypeTab, countryFilter, sortBy, reloadTrigger]);

  // Restaura suavemente a posição de rolagem salva ao voltar dos detalhes de um pedido
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedScroll = sessionStorage.getItem('ns_admin_scroll_pos');
      if (savedScroll && orders.length > 0) {
        sessionStorage.removeItem('ns_admin_scroll_pos');
        requestAnimationFrame(() => {
          window.scrollTo({ top: Number(savedScroll), behavior: 'instant' });
        });
      }
    } catch (e) {}
  }, [orders.length > 0]);

  // Auto-atualização do painel. Cada recarga faz 3 consultas pesadas ao banco (pedidos, relatório de
  // faturamento e visitas). Antes: a cada 25 s, e ao voltar para a aba disparava DUAS recargas (focus +
  // visibilitychange), mais uma ao sair da aba. Com o banco da VPS lento (20/11/2026): a cada 90 s,
  // só com a aba visível, e no máximo uma recarga a cada 60 s ao voltar para a aba.
  useEffect(() => {
    if (!user) return;

    let ultimaRecarga = Date.now();
    const recarregar = (intervaloMinimo) => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (Date.now() - ultimaRecarga < intervaloMinimo) return;
      ultimaRecarga = Date.now();
      setReloadTrigger((prev) => prev + 1);
    };

    const interval = setInterval(() => recarregar(0), 90000);
    const handleFocus = () => recarregar(60000);

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [user]);


  // Configurações do WhatsApp (Master Switch do Agente e Suporte)
  useEffect(() => {
    if (!user) return;
    let ativo = true;

    fetch('/api/admin/config')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (ativo && data) {
          if (data.agentEnabled !== undefined) setAgentEnabled(data.agentEnabled);
          if (data.whatsappSuporte) setNumeroSuporte(data.whatsappSuporte);
        }
      })
      .catch(() => {});

    return () => { ativo = false; };
  }, [user]);

  const handleToggleAgent = async () => {
    setTogglingAgent(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ agentEnabled: !agentEnabled })
      });
      if (res.ok) {
        setAgentEnabled(!agentEnabled);
      } else {
        const json = await res.json().catch(() => ({}));
        alert('Erro ao alterar status do robô: ' + (json.error || 'Erro desconhecido'));
      }
    } catch (err) {
      alert('Erro ao alterar status do robô: ' + err.message);
    } finally {
      setTogglingAgent(false);
    }
  };

  const handleLoadMoreOrders = () => {
    setLoadingMore(true);
    setPageSize(prev => prev + PAGE_SIZE);
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      router.push('/admin/login');
    } catch (err) {
      console.error(err);
    }
  };

  // Normaliza createdAt para string ISO independente do formato salvo no Firestore
  // (string ISO, Firestore Timestamp ou número epoch).
  const toISOStr = (createdAt) => {
    if (!createdAt) return null;
    if (typeof createdAt?.toDate === 'function') return createdAt.toDate().toISOString();
    if (typeof createdAt === 'string') return createdAt;
    if (typeof createdAt === 'number') return new Date(createdAt).toISOString();
    return null;
  };

  const isOrderPreLyrics = (o) => {
    if (!o) return true;
    if (o.lyrics && o.lyrics.trim().length > 10) return false;
    if (o.paymentStatus === 'PAGO' || o.paymentStatus === 'PAGAMENTO_APROVADO') return false;
    if (hasOrderGeneratedPix(o)) return false;
    const st = o.productionStatus;
    return st === 'ETAPA_1' || st === 'ETAPA_2' || st === 'ETAPA_3' || st === 'ETAPA_4' || st === 'RASCUNHO';
  };

  const getFilteredOrders = () => {
    let result = orders;

    // Filtro por tipo de geração: Principal vs Bônus vs Todas
    if (generationTypeFilter === 'BONUS') {
      result = result.filter(o => isBonusOrder(o));
    } else if (generationTypeFilter === 'MAIN') {
      result = result.filter(o => !isBonusOrder(o));
    }

    // Filtro por mercado / país (Brasil vs Estados Unidos)
    if (countryFilter === 'BR') {
      result = result.filter(o => !isUSOrder(o));
    } else if (countryFilter === 'US') {
      result = result.filter(o => isUSOrder(o));
    }

    switch (filter) {
      case 'NEW':
        result = result.filter(o => o.paymentStatus === 'PAGAMENTO_APROVADO' && o.productionStatus === 'LETRA_APROVADA');
        break;
      case 'PRODUCTION':
        result = result.filter(o => o.productionStatus === 'EM_PRODUCAO' || o.productionStatus === 'VERSOES_EM_PRODUCAO');
        break;
      case 'FINISHED':
        result = result.filter(o => o.productionStatus === 'FINALIZADO' || o.productionStatus === 'ENTREGUE');
        break;
      default:
        break;
    }

    // Combo entra nas duas abas — é venda de música E de vídeo ao mesmo tempo.
    // "MUSIC" filtra pedidos sem add-on de vídeo; "VIDEO" filtra os que têm vídeo pago.
    if (purchaseTypeTab === 'MUSIC') {
      result = result.filter(o => !o.videoAddonPaid);
    } else if (purchaseTypeTab === 'VIDEO') {
      result = result.filter(o => o.videoAddonPaid);
    } else if (purchaseTypeTab === 'CARD') {
      result = result.filter(o => isStripePayment(o));
    } else if (purchaseTypeTab === 'PIX') {
      result = result.filter(o => {
        const isPaid = o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO' || o.paidAt || o.videoAddonPaid;
        return isPaid && !isStripePayment(o);
      });
    } else if (purchaseTypeTab === 'PIX_COPIADO') {
      // Clicou para gerar PIX ou copiou o código e ainda não consta pago
      result = result.filter(o => {
        const isPaid = o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO';
        return !isPaid && hasOrderGeneratedPix(o);
      });
    }

    // Filtro de data: garante consistência imediata no cliente (mesmo com cache local)
    // Na busca a data não vale: o servidor procura em todos os dias.
    if ((dateFrom || dateTo) && !searchQuery.trim()) {
      let sDate = dateFrom;
      let eDate = dateTo || dateFrom;
      if (sDate && eDate && sDate > eDate) {
        const tmp = sDate;
        sDate = eDate;
        eDate = tmp;
      }
      const fromTimestamp = sDate ? new Date(`${sDate}T00:00:00-03:00`).getTime() : null;
      const toTimestamp = eDate ? new Date(`${eDate}T23:59:59.999-03:00`).getTime() : null;

      result = result.filter(o => {
        const createdMs = o.createdAt ? new Date(o.createdAt).getTime() : 0;
        const paidMs = o.paidAt ? new Date(o.paidAt).getTime() : 0;

        const isPaid = o.paymentStatus === 'PAGO' || o.paymentStatus === 'PAGAMENTO_APROVADO';
        const matchCreated = createdMs > 0 && (!fromTimestamp || createdMs >= fromTimestamp) && (!toTimestamp || createdMs <= toTimestamp);
        const matchPaid = isPaid && paidMs > 0 && (!fromTimestamp || paidMs >= fromTimestamp) && (!toTimestamp || paidMs <= toTimestamp);

        return matchCreated || matchPaid;
      });
    }

    // Busca por texto: telefone, nome do cliente, homenageado ou código do pedido.
    // String() garante que customerPhone numérico não quebre o .replace().
    if (searchQuery.trim()) {
      // Mensagem do cliente colada inteira: filtra só pelo número do pedido que estiver nela.
      const q = termoDeBusca(searchQuery).toLowerCase();
      const qDigits = q.replace(/\D/g, '');
      const qDigitsNo55 = qDigits.startsWith('55') && qDigits.length >= 12
        ? qDigits.substring(2)
        : (qDigits.startsWith('55') && qDigits.length >= 3 && qDigits[2] !== '9' ? qDigits.substring(2) : qDigits);

      result = result.filter(o => {
        const nameMatch = (o.customerName || '').toLowerCase().includes(q) ||
                          (o.secondGeneration?.customerName || '').toLowerCase().includes(q);
        const honoreeMatch = (o.honoreeName || '').toLowerCase().includes(q);
        const codeMatch = (o.orderNumber || o.id || '').toLowerCase().includes(q) ||
                          (o.secondGeneration?.orderNumber || o.secondGeneration?.id || '').toLowerCase().includes(q);
        const rawPhone = String(o.customerPhone || o.customer_phone_digits || '').replace(/\D/g, '');
        const rawPhoneNo55 = rawPhone.startsWith('55') && rawPhone.length >= 12
          ? rawPhone.substring(2)
          : (rawPhone.startsWith('55') && rawPhone.length >= 3 && rawPhone[2] !== '9' ? rawPhone.substring(2) : rawPhone);
        const qDigitsSuffix8 = qDigits.length >= 8 ? qDigits.slice(-8) : '';
        const qDigitsSuffix7 = qDigits.length >= 7 ? qDigits.slice(-7) : '';
        const phoneMatch = qDigits.length >= 3 && (
          rawPhone.includes(qDigits) ||
          (qDigitsNo55.length >= 3 && rawPhoneNo55.includes(qDigitsNo55)) ||
          (qDigitsNo55.length >= 3 && rawPhone.includes(qDigitsNo55)) ||
          (qDigits.length >= 3 && rawPhoneNo55.includes(qDigits)) ||
          (qDigitsSuffix8 && rawPhone.includes(qDigitsSuffix8)) ||
          (qDigitsSuffix7 && rawPhone.includes(qDigitsSuffix7))
        );
        return nameMatch || honoreeMatch || codeMatch || phoneMatch;
      });
    }

    if (paymentStatusFilter !== 'ALL') {
      // PAGAMENTO_APROVADO e PAGO são equivalentes (ver CLAUDE.md) — filtro "Pago" cobre os dois.
      result = result.filter(o =>
        paymentStatusFilter === 'PAGAMENTO_APROVADO'
          ? (o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO')
          : o.paymentStatus === paymentStatusFilter
      );
    }

    if (productionStatusFilter === 'ALL') {
      // Regra solicitada: não exibir pedidos das etapas preliminares (antes de gerar letra) na tabela principal, exceto se houver busca ativa por texto
      if (!searchQuery.trim()) {
        result = result.filter(o => !isOrderPreLyrics(o));
      }
    } else if (productionStatusFilter !== 'TODOS_INCLUINDO_RASCUNHOS') {
      result = result.filter(o => o.productionStatus === productionStatusFilter);
    }

    if (providerFilter !== 'ALL') {
      result = result.filter(o => o.sunoProvider === providerFilter);
    }

    // Ordenação — client-side porque a lista já está toda carregada em memória (evita depender de
    // índice composto novo no Firestore só pra isso, ver .claude/rules/database.md). paidAt ausente
    // vai sempre para o fim, em qualquer direção de ordenação.
    const sorted = [...result];
    const getTime = (v) => {
      const iso = toISOStr(v);
      return iso ? new Date(iso).getTime() : null;
    };
    sorted.sort((a, b) => {
      const field = sortBy.startsWith('paidAt') ? 'paidAt' : 'createdAt';
      const dir = sortBy.endsWith('_asc') ? 1 : -1;
      const ta = getTime(a[field]);
      const tb = getTime(b[field]);
      if (ta === null && tb === null) return 0;
      if (ta === null) return 1;
      if (tb === null) return -1;
      return (ta - tb) * dir;
    });

    return sorted;
  };

  // Quantas vezes o mesmo telefone aparece nos pedidos já CARREGADOS (não só nos filtrados) — é uma
  // noção de "cliente recorrente", não uma contagem oficial: se a paginação ainda não carregou tudo
  // (ver hasMoreOrders/"Carregar todos"), pedidos antigos desse telefone fora da página não entram
  // na conta. useMemo para não escanear todos os pedidos de novo a cada linha da tabela.
  const phoneOrderCounts = useMemo(() => {
    const counts = {};
    for (const o of orders) {
      const phone = String(o.customerPhone || '').replace(/\D/g, '');
      if (!phone) continue;
      counts[phone] = (counts[phone] || 0) + 1;
    }
    return counts;
  }, [orders]);

  // "2x cliente": mostra só os pedidos daquele telefone (em todo o período) e sobe até a busca.
  const filtrarPorTelefone = (telefone) => {
    const digitos = String(telefone || '').replace(/\D/g, '');
    if (!digitos) return;
    setSearchQuery(digitos.length > 11 && digitos.startsWith('55') ? digitos.slice(2) : digitos);
    setDateFrom('');
    setDateTo('');
    if (typeof document !== 'undefined') {
      document.getElementById('admin-search')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  // Pedidos filtrados pelo país/mercado para abas e contadores de status
  const countryFilteredOrders = useMemo(() => {
    if (countryFilter === 'BR') return orders.filter(o => !isUSOrder(o));
    if (countryFilter === 'US') return orders.filter(o => isUSOrder(o));
    return orders;
  }, [orders, countryFilter]);

  // Contagem de pedidos reais a partir da etapa de Letra Gerada (excluindo etapas preliminares 1 a 4)
  const activeOrdersCount = useMemo(() => {
    return countryFilteredOrders.filter(o => !isOrderPreLyrics(o)).length;
  }, [countryFilteredOrders]);

  // Contagens do banco (todo o período). Sem elas, conta os pedidos carregados e marca com "+" se há mais.
  const contagens = generationTypeFilter === 'MAIN' ? resumo?.contagens : null;
  const contar = (id) => {
    if (contagens) return contagens[countryFilter]?.[id] ?? 0;
    const n = {
      ALL: activeOrdersCount,
      NEW: countryFilteredOrders.filter(o => o.paymentStatus === 'PAGAMENTO_APROVADO' && o.productionStatus === 'LETRA_APROVADA').length,
      PRODUCTION: countryFilteredOrders.filter(o => o.productionStatus === 'EM_PRODUCAO' || o.productionStatus === 'VERSOES_EM_PRODUCAO').length,
      FINISHED: countryFilteredOrders.filter(o => o.productionStatus === 'FINALIZADO' || o.productionStatus === 'ENTREGUE').length,
    }[id];
    return hasMoreOrders ? `${n}+` : n;
  };
  const contarPais = (id) => {
    if (contagens) return contagens[id].ALL;
    const n = id === 'ALL' ? orders.length : orders.filter(o => isUSOrder(o) === (id === 'US')).length;
    return hasMoreOrders ? `${n}+` : n;
  };

  // Os cards de faturamento/vendas/pedidos do topo viraram um componente próprio (pedido 12/09/2026:
  // "os valores não estão batendo" com a tabela Vendas por dia) — ver src/components/FaturamentoCards.jsx
  // pro porquê de precisar de consulta independente desta lista paginada.

  const parseAmount = (val, fallback = null) => {
    if (val === undefined || val === null || val === '') return fallback;
    if (typeof val === 'number') return val;
    if (typeof val === 'string') {
      const parsed = parseFloat(val.replace(',', '.'));
      if (!isNaN(parsed)) return parsed;
    }
    return fallback;
  };

  // O valor exibido soma expectedAmount (calculado pelo SERVIDOR a partir do catálogo em
  // src/lib/pricing.js, ver C-05 no AUDIT_REPORT.md) — nunca o campo `total`, que é escrito pelo
  // navegador do cliente e pode ficar ausente se essa escrita falhar silenciosamente, subestimando
  // o faturamento real. `total` só entra como fallback em pedidos antigos sem `expectedAmount`.
  // As condições contra 'FINALIZADO'/'ENTREGUE' foram removidas: são valores de `productionStatus`,
  // nunca de `paymentStatus` — nunca bateram, é código morto de uma confusão entre os dois campos.
  const AUDIO_PRICE = getPriceForSku('audio_only'); // 9.99, preço base sem variação por pedido
  const VIDEO_PRICE = getPriceForSku('video_addon'); // 6.90
  const PLAYBACK_PRICE = getPriceForSku('playback_addon'); // 4.99
  const CARTA_PRICE = getPriceForSku('carta_addon'); // 3.99

  // Reconstrói o que o pedido tem CONFIRMADO por produto (música / vídeo / playback), a partir dos
  // flags que applyPaymentApproval grava por aprovação — nunca de `expectedAmount`, que é
  // sobrescrito a cada nova cobrança criada em /api/payments/create. Antes disso, a coluna Valor da
  // tabela "regredia" pro preço do add-on assim que o cliente comprava vídeo/playback depois da
  // música, escondendo o que já tinha sido pago (achado do admin, 31/08/2026).
  const getOrderProductBreakdown = (o) => {
    if (isUSOrder(o)) {
      const isPaid = o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO' || Boolean(o.paidAt);
      if (!isPaid) return { items: [], total: 0, isUS: true };

      const totalCents = o.extras?.usPaidCents || (o.extras?.total ? Math.round(o.extras.total * 100) : null) || (o.total ? Math.round(o.total * 100) : null) || (o.expectedAmount ? Math.round(o.expectedAmount * 100) : 499);
      const total = totalCents / 100;
      const sku = o.usPackageSku || o.extras?.usPackageSku || o.extras?.us?.sku || o.us?.sku || 'audio_only';
      const names = {
        audio_only: 'The Song (Música)',
        combo_carta: 'The Letter (+ Carta)',
        combo: 'The Film (+ Vídeo)',
        combo_retrospectiva: 'The Keepsake (+ Retrospectiva)'
      };
      return {
        items: [{ label: `🇺🇸 ${names[sku] || 'The Song (EUA)'}`, amount: total }],
        total,
        isUS: true
      };
    }

    const amountByTxid = o.paymentIntentAmountByTxid || {};
    const items = [];
    const isPaidMusic = o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO';

    if (isPaidMusic) {
      let musicAmount = parseAmount(amountByTxid[o.paymentId], null);
      if (musicAmount === null) musicAmount = parseAmount(o.expectedAmount, null);
      if (musicAmount === null || musicAmount === 0) musicAmount = AUDIO_PRICE;
      // Vídeo concedido pelo próprio SKU da música (combo/recovery_combo) tem hasVideoAccess sem
      // videoPaymentId próprio — é a mesma cobrança, uma única cobrança paga por dois produtos.
      // Separa em dois itens (preço base da música + o excedente) pra sempre aparecer a seta de
      // detalhamento quando o cliente levou os dois, mesmo pagando tudo de uma vez só (achado do
      // admin, 31/08/2026: combo não mostrava a seta porque virava um item só).
      const videoIncludedNoCharge = Boolean(o.hasVideoAccess && !o.videoPaymentId);
      if (videoIncludedNoCharge && musicAmount > AUDIO_PRICE) {
        items.push({ label: '🎵 Música (combo)', amount: AUDIO_PRICE });
        items.push({ label: '🎬 Vídeo (combo)', amount: musicAmount - AUDIO_PRICE });
      } else {
        items.push({
          label: videoIncludedNoCharge ? '🎵 Música + 🎬 Vídeo (combo)' : 'Música',
          amount: musicAmount,
        });
      }
    }

    if (o.videoAddonPaid && o.videoPaymentId) {
      let videoAmount = parseAmount(amountByTxid[o.videoPaymentId], null);
      if (videoAmount === null || videoAmount === 0) videoAmount = VIDEO_PRICE;
      items.push({ label: '🎬 Vídeo (add-on)', amount: videoAmount });
    }

    if (o.playbackAddonPaid && o.playbackPaymentId) {
      let playbackAmount = parseAmount(amountByTxid[o.playbackPaymentId], null);
      if (playbackAmount === null || playbackAmount === 0) playbackAmount = PLAYBACK_PRICE;
      items.push({ label: '🎧 Playback (add-on)', amount: playbackAmount });
    }

    if (o.cartaAddonPaid && o.cartaPaymentId) {
      let cartaAmount = parseAmount(amountByTxid[o.cartaPaymentId], null);
      if (cartaAmount === null || cartaAmount === 0) cartaAmount = CARTA_PRICE;
      items.push({ label: '💌 Carta (add-on)', amount: cartaAmount });
    }

    const total = items.reduce((sum, item) => sum + item.amount, 0);
    return { items, total };
  };

  // getFaturamentoMusicas/Videos/Total, getVendasCount e getGastoGeracaoMusicas viraram
  // FaturamentoCards.jsx (pedido 12/09/2026) — a lógica de valor combo/vídeo separado e o custo por
  // geração da Kie.ai continuam do mesmo jeito lá, só a fonte dos pedidos mudou (consulta própria por
  // data de PAGAMENTO em vez de reaproveitar esta lista, filtrada por data de CRIAÇÃO).



  // Reconciliação no servidor: varre pedidos presos em GERANDO_AUDIO e pagamentos ainda em
  // AGUARDANDO_PAGAMENTO, confirmando cada um direto na Kie.ai e na Efí. Existe porque a via normal
  // (webhook + polling do navegador do cliente) morre junto com a aba do cliente — ver o comentário
  // de topo de src/app/api/orders/reconcile/route.js.

  // Varredura de conferência de pagamentos (pedido 20/09/2026): cruza as cobranças geradas com o
  // status REAL na Efí e mostra as que foram pagas e não liberaram nada. Duas etapas de propósito —
  // primeiro o relatório (GET, não muda nada), e só depois de ver a lista é que o admin confirma
  // (POST). Ver src/app/api/orders/audit-payments/route.js.
  // Carrega o número salvo ao abrir o painel. Se nunca foi salvo, mostra o padrão do código, que
  // é o que as páginas do cliente estão usando de fato.
  useEffect(() => {
    let cancelado = false;
    const lerComRetentativa = async () => {
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        const cfg = await lerConfigSite();
        if (cfg?.sunoPrimaryProvider || tentativa === 2) return cfg;
        await new Promise((r) => setTimeout(r, 2000));
      }
      return null;
    };
    lerComRetentativa().then((cfg) => {
      if (cancelado) return;
      setNumeroSuporte(cfg?.whatsappSuporte || WHATSAPP_SUPORTE_PADRAO);
      if (cfg?.sunoPrimaryProvider) {
        setSunoPrimaryProvider(cfg.sunoPrimaryProvider);
      } else {
        setMsgProvider('Não consegui ler o provedor salvo agora (banco lento). Atualize a página em instantes.');
      }
      if (cfg?.efiPrimaryAccount) {
        setEfiPrimaryAccount(cfg.efiPrimaryAccount === 'fallback' ? 'fallback' : 'primary');
      }
      if (cfg?.efiFallbackConfigured !== undefined) {
        setEfiFallbackConfigured(Boolean(cfg.efiFallbackConfigured));
      }
      if (cfg?.contingencyMode !== undefined) {
        setContingencyMode(Boolean(cfg.contingencyMode));
      }
      if (cfg?.sunoWorkerHeartbeat !== undefined) {
        setSunoWorkerHeartbeat(cfg.sunoWorkerHeartbeat);
      }
    });
    return () => { cancelado = true; };
  }, []);

  const handleToggleContingencia = async () => {
    const novoValor = !contingencyMode;
    setSalvandoContingencia(true);
    setMsgContingencia('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ contingencyMode: novoValor }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsgContingencia(data.error || 'Não foi possível alterar.');
        return;
      }
      setContingencyMode(Boolean(data.contingencyMode));
      setMsgContingencia(`✅ Salvo: Modo Contingência ${data.contingencyMode ? 'ATIVADO (clientes irão pro WhatsApp)' : 'DESATIVADO (geração automática via API)'}.`);
    } catch (err) {
      setMsgContingencia('Falha de conexão ao salvar.');
    } finally {
      setSalvandoContingencia(false);
    }
  };

  const handleSalvarProvider = async (novoProvider) => {
    const providerEscolhido = novoProvider || sunoPrimaryProvider;
    setSalvandoProvider(true);
    setMsgProvider('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ sunoPrimaryProvider: providerEscolhido }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsgProvider(`${data.error || 'Não foi possível salvar.'} O banco pode estar lento: tente de novo em instantes.`);
        return;
      }
      setSunoPrimaryProvider(data.sunoPrimaryProvider);
      const nomes = {
        kie: 'Kie.ai',
        unifically: 'Unifically',
        salpx: 'Salpx',
        suno_local: 'Suno Local (Robô PC)'
      };
      setMsgProvider(`✅ Salvo: Provedor principal alterado para ${nomes[data.sunoPrimaryProvider] || data.sunoPrimaryProvider}.`);
    } catch (err) {
      setMsgProvider('Falha de conexão ao salvar.');
    } finally {
      setSalvandoProvider(false);
    }
  };

  const handleSalvarEfiAccount = async (novaConta) => {
    setSalvandoEfiAccount(true);
    setMsgEfiAccount('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ efiPrimaryAccount: novaConta }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsgEfiAccount(data.error || 'Não foi possível salvar.');
        return;
      }
      setEfiPrimaryAccount(data.efiPrimaryAccount === 'fallback' ? 'fallback' : 'primary');
      setMsgEfiAccount(
        data.efiPrimaryAccount === 'fallback'
          ? '✅ Salvo: Novos PIX serão gerados pela Conta 2 (EFI_CONTA2_*).'
          : '✅ Salvo: Novos PIX serão gerados pela Conta 1 (EFI_*).'
      );
    } catch (err) {
      setMsgEfiAccount('Falha de conexão ao salvar.');
    } finally {
      setSalvandoEfiAccount(false);
    }
  };

  const handleDispararTesteRobo = async () => {
    setTestandoRobo(true);
    setTesteRoboStatus('Criando pedido de teste...');
    setTesteRoboAudioUrl(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/suno-local/test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.orderId) {
        setTesteRoboStatus(`❌ Falha ao criar teste: ${data.error || 'Erro desconhecido'}`);
        setTestandoRobo(false);
        return;
      }

      setTesteRoboStatus(`⏳ Pedido de teste criado! Aguardando o robô local no seu PC detectar...`);
      const testOrderId = data.orderId;

      let tentativas = 0;
      const interval = setInterval(async () => {
        tentativas++;
        if (tentativas > 60) {
          clearInterval(interval);
          setTesteRoboStatus('⚠️ Tempo limite (3 min). Verifique se o iniciar-robo.bat está aberto no seu PC.');
          setTestandoRobo(false);
          return;
        }

        try {
          const checkRes = await fetch(`/api/admin/suno-local/test?orderId=${testOrderId}`, {
            headers: { Authorization: `Bearer ${idToken}` }
          });
          const checkData = await checkRes.json().catch(() => ({}));
          if (checkData?.order) {
            const o = checkData.order;
            if (o.status_robo === 'PROCESSANDO') {
              setTesteRoboStatus('🔄 Robô detectou o teste! Gerando a música no Suno.com...');
            } else if (o.status_robo === 'CONCLUIDO' || o.musicUrl) {
              clearInterval(interval);
              setTesteRoboStatus('🎉 Sucesso! Música gerada e salva com sucesso no Cloudflare R2:');
              setTesteRoboAudioUrl(o.musicUrl);
              setTestandoRobo(false);
            } else if (o.status_robo === 'FALHA_LOCAL') {
              clearInterval(interval);
              setTesteRoboStatus(`❌ Erro no robô local: ${o.robo_erro || 'Falha ao processar.'}`);
              setTestandoRobo(false);
            }
          }
        } catch (pollErr) {}
      }, 3000);

    } catch (err) {
      setTesteRoboStatus(`❌ Erro de conexão: ${err.message}`);
      setTestandoRobo(false);
    }
  };

  const handleSalvarNumeroSuporte = async () => {
    const normalizado = normalizarNumeroWhatsapp(numeroSuporte);
    if (!normalizado) {
      setMsgNumero('Número inválido. Use DDD + número, por exemplo 94991064043.');
      return;
    }
    setSalvandoNumero(true);
    setMsgNumero('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ whatsappSuporte: normalizado }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsgNumero(data.error || 'Não foi possível salvar.');
        return;
      }
      setNumeroSuporte(data.whatsappSuporte);
      setMsgNumero('✅ Salvo. Os botões do site já apontam para este número.');
    } catch (err) {
      setMsgNumero('Falha de conexão ao salvar.');
    } finally {
      setSalvandoNumero(false);
    }
  };

  const handleAuditPayments = async (aplicar = false, nextOffset = 0) => {
    if (aplicar && !confirm('Confirmar e liberar TODOS os pagamentos encontrados nesta varredura?')) return;

    setAuditing(true);
    if (!aplicar && nextOffset === 0) setAuditResult(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const params = new URLSearchParams({
        dias: String(auditDias),
        offset: String(nextOffset)
      });
      if (auditSoCopiaram) params.set('pixCopiado', 'true');

      const bodyPayload = (aplicar && auditResult?.itens?.length) ? JSON.stringify({ itens: auditResult.itens }) : undefined;

      const res = await fetch(`/api/orders/audit-payments?${params}`, {
        method: aplicar ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: bodyPayload,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (nextOffset > 0 && auditResult && !aplicar) {
          const combinedItens = [...(auditResult.itens || []), ...(data.itens || [])];
          setAuditResult({
            ...data,
            itens: combinedItens,
            pagosNaoLiberados: combinedItens.length,
            valorTotal: Number(combinedItens.reduce((s, p) => s + (p.valor || 0), 0).toFixed(2)),
            verificados: (auditResult.verificados || 0) + data.verificados,
            totalVerificadosAteAgora: data.totalVerificadosAteAgora
          });
        } else {
          setAuditResult(data);
        }
      } else {
        setAuditResult({ error: data.error || 'Falha na varredura.' });
      }
    } catch (e) {
      setAuditResult({ error: 'Falha de conexão na varredura.' });
    } finally {
      setAuditing(false);
    }
  };



  const getStatusBadgeColor = (status) => {
    switch (status) {
      case 'PAGAMENTO_APROVADO':
      case 'FINALIZADO':
      case 'ENTREGUE':
        return '#059669'; // verde escuro
      case 'EM_PRODUCAO':
      case 'VERSOES_EM_PRODUCAO':
        return '#7c3aed'; // roxo
      case 'LETRA_GERADA':
      case 'LETRA_CRIADA':
      case 'AGUARDANDO_APROVACAO':
        return '#d97706'; // laranja
      case 'ETAPA_1':
      case 'ETAPA_2':
      case 'ETAPA_3':
      case 'ETAPA_4':
        return '#2563eb'; // azul
      default:
        return '#64748b'; // cinza
    }
  };

  const formatDateWithTime = (createdAt) => {
    if (!createdAt) return 'N/A';
    try {
      let dateObj;
      if (createdAt?.toDate) {
        dateObj = createdAt.toDate();
      } else if (typeof createdAt === 'string' || typeof createdAt === 'number') {
        dateObj = new Date(createdAt);
      }
      if (!dateObj || isNaN(dateObj.getTime())) return 'N/A';

      const day = String(dateObj.getDate()).padStart(2, '0');
      const month = String(dateObj.getMonth() + 1).padStart(2, '0');
      const year = dateObj.getFullYear();
      const hours = String(dateObj.getHours()).padStart(2, '0');
      const minutes = String(dateObj.getMinutes()).padStart(2, '0');

      return `${day}/${month}/${year} às ${hours}:${minutes}`;
    } catch {
      return 'N/A';
    }
  };

  // Funções de Exclusão conectadas à API resiliente
  const handleDeleteSingleOrder = async (id, orderNumber) => {
    if (!confirm(`Deseja realmente excluir permanentemente a solicitação ${orderNumber || id}?`)) return;
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/orders/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
        body: JSON.stringify({ orderId: id })
      });
      if (res.ok) {
        setSelectedOrderIds(prev => prev.filter(item => item !== id));
        setOrders(prev => {
          const updated = prev.filter(item => item.id !== id);
          setCachedOrders(buildCacheKey(), updated);
          return updated;
        });
      } else {
        alert("Falha ao excluir a solicitação.");
      }
    } catch (err) {
      console.error("Erro ao excluir solicitação:", err);
      alert("Falha ao excluir a solicitação.");
    }
  };

  const handleDeleteSelectedOrders = async () => {
    if (selectedOrderIds.length === 0) return;
    if (!confirm(`Deseja realmente excluir permanentemente as ${selectedOrderIds.length} solicitações selecionadas?`)) return;

    setDeletingOrders(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/orders/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
        body: JSON.stringify({ orderIds: selectedOrderIds })
      });

      if (res.ok) {
        const idsToRemove = [...selectedOrderIds];
        setSelectedOrderIds([]);
        setOrders(prev => {
          const updated = prev.filter(item => !idsToRemove.includes(item.id));
          setCachedOrders(buildCacheKey(), updated);
          return updated;
        });
        alert("Solicitações excluídas com sucesso!");
      } else {
        alert("Falha ao excluir solicitações.");
      }
    } catch (err) {
      console.error("Erro ao excluir em massa:", err);
      alert("Ocorreu um erro ao excluir as solicitações.");
    } finally {
      setDeletingOrders(false);
    }
  };

  const toggleSelectAll = (filteredList) => {
    if (selectedOrderIds.length === filteredList.length) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(filteredList.map(o => o.id));
    }
  };

  const toggleSelectOrder = (id) => {
    setSelectedOrderIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };

  if (checkingAuth) {
    return (
      <div style={styles.loadingWrapper}>
        <div style={styles.spinner} />
      </div>
    );
  }

  const filteredOrders = getFilteredOrders();

  const ABAS_PRINCIPAIS = [
    { id: 'ORDERS', label: `Pedidos (${activeOrdersCount})`, Icon: Package },
    { id: 'FINANCEIRO', label: 'Financeiro', Icon: Wallet },
    { id: 'RECUPERACAO', label: 'Recuperação PIX', Icon: MessageCircle },
    { id: 'ATENDIMENTOS', label: 'Atendimentos', Icon: MessagesSquare },
    { id: 'DASHBOARD', label: 'Dashboard', Icon: BarChart3, isLink: true, href: '/admin/dashboard' },
    { id: 'ANUNCIOS', label: 'Anúncios', Icon: Megaphone, isLink: true, href: '/admin/anuncios' },
    { id: 'AUTOMACAO', label: 'Automação', Icon: Bot, isLink: true, href: '/admin/automacao' },
  ];
  const ABAS_MAIS = [
    { id: 'CONTAS', label: 'Contas', Icon: UserRound },
    { id: 'STUCK', label: 'Conferir pagamentos', Icon: SearchCheck },
    { id: 'TIMBRES', label: 'Timbres', Icon: Mic },
    { id: 'VOZ', label: 'Clonagem de voz', Icon: Mic, isLink: true, href: '/admin/voz' },
    { id: 'REMIX', label: 'Remix', Icon: SlidersHorizontal },
    { id: 'CARTAS', label: 'Cartas', Icon: Mail, isLink: true, href: '/admin/cartas' },
    { id: 'NOTAS', label: 'Notas fiscais', Icon: Receipt, isLink: true, href: '/admin/notas' },
    { id: 'PAISES_EUA', label: 'Países EUA', Icon: Globe, isLink: true, href: '/admin/paises-eua' },
    { id: 'LIMITES', label: 'Limites', Icon: Gauge },
    { id: 'AJUSTES', label: 'Ajustes', Icon: Settings },
  ];
  const abaMaisAtiva = ABAS_MAIS.find(t => t.id === activeTab && !t.isLink);
  const abaBase = { padding: '7px 13px', borderRadius: '8px', fontSize: '0.82rem', border: 'none', cursor: 'pointer', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '6px', textDecoration: 'none', transition: 'background-color 0.15s ease' };
  const renderAba = (tab, noMenu = false) => {
    const isActive = activeTab === tab.id;
    const estilo = {
      ...abaBase,
      width: noMenu ? '100%' : undefined,
      fontWeight: isActive ? 700 : 600,
      color: isActive ? '#ffffff' : '#475569',
      backgroundColor: isActive ? '#0f172a' : 'transparent',
    };
    const conteudo = (<><tab.Icon size={15} aria-hidden="true" /><span>{tab.label}</span></>);
    if (tab.isLink) {
      return <Link key={tab.id} href={tab.href} role={noMenu ? 'menuitem' : undefined} style={{ ...estilo, color: '#475569', backgroundColor: 'transparent' }}>{conteudo}</Link>;
    }
    return (
      <button key={tab.id} type="button" role={noMenu ? 'menuitem' : undefined} onClick={() => { setActiveTab(tab.id); setMaisAberto(false); }} style={estilo}>
        {conteudo}
      </button>
    );
  };

  return (
    <div style={styles.wrapper}>
      {/* Header Clean & Moderno — Taste Skill v2 / Impeccable */}
      <header style={{
        backgroundColor: '#ffffff',
        borderBottom: '1px solid #e2e8f0',
        position: 'sticky',
        top: 0,
        zIndex: 50,
        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
      }}>
        {/* Linha 1: Brand + Status Badges + Ações Globais */}
        <div style={{
          maxWidth: '1380px',
          margin: '0 auto',
          padding: '12px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
          flexWrap: 'wrap',
        }} className="adm-hd">
          <div className="adm-hd-brand" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <Link href="/admin" style={{ display: 'flex', alignItems: 'center', gap: '10px', textDecoration: 'none' }}>
              <Image src="/logo.png" alt="NSMusic" width={32} height={32} style={{ height: '32px', width: 'auto' }} priority />
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '1rem', color: '#0f172a', fontWeight: '800', letterSpacing: '-0.02em' }}>NS Music</span>
                <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#475569', background: '#f1f5f9', border: '1px solid #e2e8f0', padding: '2px 8px', borderRadius: '6px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Admin
                </span>
              </div>
            </Link>
          </div>

          <div className="adm-hd-right" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <div className="adm-hd-badges">
              <UnificallyCreditsBadge />
              <KieCreditsBadge />
              <WhatsAppUsageBadge />
            </div>

            <button
              type="button"
              className="adm-hd-btn"
              aria-label="Atualizar"
              onClick={() => setReloadTrigger((prev) => prev + 1)}
              disabled={loadingOrders || isRefreshing}
              style={{
                background: '#f8fafc',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '0.8rem',
                fontWeight: '700',
                color: '#475569',
                cursor: (loadingOrders || isRefreshing) ? 'default' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                transition: 'all 0.15s ease',
              }}
              title={lastRefreshedAt ? `Última atualização: ${lastRefreshedAt.toLocaleTimeString('pt-BR')}` : 'Atualizar'}
            >
              <RefreshCw size={13} style={{ transform: isRefreshing ? 'rotate(180deg)' : 'none', transition: 'transform 0.5s' }} />
              <span className="adm-hd-lbl">{isRefreshing ? 'Atualizando...' : 'Atualizar'}</span>
            </button>

            <button
              type="button"
              className="adm-hd-btn"
              aria-label="Sair"
              onClick={handleLogout}
              style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '0.8rem',
                fontWeight: '700',
                color: '#b91c1c',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                transition: 'all 0.15s ease',
              }}
              title="Sair do painel administrativo"
            >
              <LogOut size={13} />
              <span className="adm-hd-lbl">Sair</span>
            </button>
          </div>
        </div>

        {/* Linha 2: Sub-Navbar com Abas Elegantes e Limpas */}
        <div style={{
          backgroundColor: '#f8fafc',
          borderTop: '1px solid #f1f5f9',
          padding: '4px 20px',
        }}>
          <div style={{
            maxWidth: '1380px',
            margin: '0 auto',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            paddingBottom: '2px',
            position: 'relative',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch', flex: '1 1 auto', minWidth: 0 }}>
              {ABAS_PRINCIPAIS.map(tab => renderAba(tab))}
            </div>
            <div style={{ flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setMaisAberto(v => !v)}
                aria-expanded={maisAberto}
                aria-haspopup="menu"
                style={{
                  ...abaBase,
                  fontWeight: abaMaisAtiva ? 700 : 600,
                  color: abaMaisAtiva ? '#ffffff' : '#475569',
                  backgroundColor: abaMaisAtiva ? '#0f172a' : 'transparent',
                }}
              >
                <MoreHorizontal size={15} aria-hidden="true" />
                <span>{abaMaisAtiva ? abaMaisAtiva.label : 'Mais'}</span>
              </button>
              {maisAberto && (
                <div role="menu" style={{ position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 60, minWidth: '200px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '6px', boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  {ABAS_MAIS.map(tab => renderAba(tab, true))}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main style={{ flex: 1, padding: '32px 0' }}>
        <div className="container" style={{ maxWidth: '1280px', margin: '0 auto', padding: '0 20px' }}>
          
          {activeTab === 'RECUPERACAO' ? (
            <AbandonedPixRecoveryPanel />
          ) : activeTab === 'ATENDIMENTOS' ? (
            <AbaAtendimentos authUser={user} />
          ) : activeTab === 'CONTAS' ? (
            <AbaContas authUser={user} />
          ) : activeTab === 'FINANCEIRO' ? (
            <AbaFinanceiro />
          ) : activeTab === 'REMIX' ? (
            <AbaRemixCover orders={orders} initialOrderId={remixOrderId} />
          ) : activeTab === 'TIMBRES' ? (
            <TabelaTimbresClientes />
          ) : activeTab === 'LIMITES' ? (
            <LimitesCota />
          ) : activeTab === 'AJUSTES' ? (
            <div style={{ maxWidth: '760px' }}>
              <h2 style={{ fontSize: '1.2rem', fontWeight: '800', color: '#0f172a', margin: '0 0 4px' }}>Ajustes</h2>
              <p style={{ fontSize: '0.85rem', color: '#64748b', margin: '0 0 20px' }}>
                Configurações que valem para o site inteiro. Mudam na hora, sem precisar de deploy.
              </p>
              {/* Barra de Controle Master do Agente WhatsApp */}
              <div className="admin-agent-bar" style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 16px',
                borderRadius: '12px',
                background: agentEnabled ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)',
                border: agentEnabled ? '1.5px solid #10b981' : '1.5px solid #ef4444',
                marginBottom: '24px',
                flexWrap: 'wrap',
                gap: '10px',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  <span className="admin-agent-icon" style={{ fontSize: '1.3rem', flexShrink: 0 }}>{agentEnabled ? '🤖' : '🛑'}</span>
                  <div style={{ minWidth: 0 }}>
                    <h4 className="admin-agent-title" style={{ margin: 0, fontSize: '0.92rem', fontWeight: '800', color: agentEnabled ? '#047857' : '#b91c1c' }}>
                      Robô WhatsApp: {agentEnabled ? 'ATIVADO' : 'DESATIVADO (Atendimento 100% Humano)'}
                    </h4>
                    <p className="admin-agent-desc" style={{ margin: '2px 0 0 0', fontSize: '0.8rem', color: '#475569' }}>
                      {agentEnabled
                        ? 'A IA está conversando com clientes no WhatsApp. Se quiser assumir sem interferência, desative aqui.'
                        : 'A IA está 100% em silêncio no WhatsApp. Você pode conversar livremente com os clientes.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  className="admin-agent-btn"
                  onClick={handleToggleAgent}
                  disabled={togglingAgent}
                  style={{
                    padding: '8px 16px',
                    fontSize: '0.82rem',
                    fontWeight: '800',
                    borderRadius: '8px',
                    backgroundColor: agentEnabled ? '#ef4444' : '#10b981',
                    color: '#ffffff',
                    border: 'none',
                    cursor: 'pointer',
                    boxShadow: agentEnabled ? '0 4px 12px rgba(239, 68, 68, 0.3)' : '0 4px 12px rgba(16, 185, 129, 0.3)',
                    transition: 'all 0.2s ease',
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {togglingAgent ? 'Salvando...' : (agentEnabled ? '🛑 Desativar' : '✅ Ativar')}
                </button>
              </div>

              {/* Número de WhatsApp do suporte. Editável aqui de propósito: é para onde TODOS os
                  botões "Falar no WhatsApp" do site mandam o cliente, e trocar isso no código
                  exigiria deploy (pedido 21/09/2026, número principal suspenso). */}
              <div style={{
                marginTop: '16px',
                padding: '12px 16px',
                borderRadius: '12px',
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                flexWrap: 'wrap',
              }}>
                <label htmlFor="numeroSuporte" style={{ fontSize: '0.82rem', fontWeight: '700', color: '#334155' }}>
                  📱 WhatsApp do suporte
                </label>
                <input
                  id="numeroSuporte"
                  type="tel"
                  value={numeroSuporte}
                  onChange={(e) => { setNumeroSuporte(e.target.value); setMsgNumero(''); }}
                  placeholder="94991064043"
                  style={{
                    flex: '1 1 160px',
                    minWidth: '140px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '0.88rem',
                  }}
                />
                <button
                  type="button"
                  onClick={handleSalvarNumeroSuporte}
                  disabled={salvandoNumero}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: 'none',
                    background: salvandoNumero ? '#94a3b8' : '#7c3aed',
                    color: '#fff',
                    fontWeight: '700',
                    fontSize: '0.85rem',
                    cursor: salvandoNumero ? 'default' : 'pointer',
                  }}
                >
                  {salvandoNumero ? 'Salvando...' : 'Salvar'}
                </button>
                {msgNumero && (
                  <span style={{ fontSize: '0.8rem', color: msgNumero.startsWith('✅') ? '#059669' : '#dc2626', flexBasis: '100%' }}>
                    {msgNumero}
                  </span>
                )}
              </div>

              {/* Provedor Principal da Música (IA): permite alternar entre Unifically e Kie.ai sem deploy.
                  Quem for escolhido como principal é tentado primeiro; em caso de falha/timeout (>3min),
                  o sistema executa failover automático para o secundário. */}
              <div style={{
                marginTop: '16px',
                padding: '14px 16px',
                borderRadius: '12px',
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <span style={{ fontSize: '0.88rem', fontWeight: '700', color: '#1e293b' }}>
                      🎹 Provedor Principal de Música (IA)
                    </span>
                    <span style={{ display: 'block', fontSize: '0.78rem', color: '#64748b' }}>
                      Se o principal falhar (falta de crédito, erro ou &gt; 3 min gerando), o fallback entra automaticamente.
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => handleSalvarProvider('unifically')}
                      disabled={salvandoProvider}
                      style={{
                        padding: '7px 14px',
                        borderRadius: '8px',
                        border: '1.5px solid ' + (sunoPrimaryProvider === 'unifically' ? '#7c3aed' : '#cbd5e1'),
                        background: sunoPrimaryProvider === 'unifically' ? '#7c3aed' : '#ffffff',
                        color: sunoPrimaryProvider === 'unifically' ? '#ffffff' : '#334155',
                        fontWeight: '700',
                        fontSize: '0.82rem',
                        cursor: salvandoProvider ? 'default' : 'pointer'
                      }}
                    >
                      {sunoPrimaryProvider === 'unifically' ? '⭐ Unifically (Principal)' : 'Unifically'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSalvarProvider('kie')}
                      disabled={salvandoProvider}
                      style={{
                        padding: '7px 14px',
                        borderRadius: '8px',
                        border: '1.5px solid ' + (sunoPrimaryProvider === 'kie' ? '#7c3aed' : '#cbd5e1'),
                        background: sunoPrimaryProvider === 'kie' ? '#7c3aed' : '#ffffff',
                        color: sunoPrimaryProvider === 'kie' ? '#ffffff' : '#334155',
                        fontWeight: '700',
                        fontSize: '0.82rem',
                        cursor: salvandoProvider ? 'default' : 'pointer'
                      }}
                    >
                      {sunoPrimaryProvider === 'kie' ? '⭐ Kie.ai (Principal)' : 'Kie.ai'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSalvarProvider('salpx')}
                      disabled={salvandoProvider}
                      title="Mais barata. Não faz voz do cliente nem remix: esses pedidos continuam na Kie."
                      style={{
                        padding: '7px 14px',
                        borderRadius: '8px',
                        border: '1.5px solid ' + (sunoPrimaryProvider === 'salpx' ? '#16a34a' : '#cbd5e1'),
                        background: sunoPrimaryProvider === 'salpx' ? '#16a34a' : '#ffffff',
                        color: sunoPrimaryProvider === 'salpx' ? '#ffffff' : '#334155',
                        fontWeight: '700',
                        fontSize: '0.82rem',
                        cursor: salvandoProvider ? 'default' : 'pointer'
                      }}
                    >
                      {sunoPrimaryProvider === 'salpx' ? '⭐ Salpx (Principal)' : 'Salpx'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSalvarProvider('suno_local')}
                      disabled={salvandoProvider}
                      style={{
                        padding: '7px 14px',
                        borderRadius: '8px',
                        border: '1.5px solid ' + (sunoPrimaryProvider === 'suno_local' ? '#0284c7' : '#cbd5e1'),
                        background: sunoPrimaryProvider === 'suno_local' ? '#0284c7' : '#ffffff',
                        color: sunoPrimaryProvider === 'suno_local' ? '#ffffff' : '#334155',
                        fontWeight: '700',
                        fontSize: '0.82rem',
                        cursor: salvandoProvider ? 'default' : 'pointer'
                      }}
                    >
                      {sunoPrimaryProvider === 'suno_local' ? '⭐ Suno Local (Robô PC)' : '🖥️ Suno Local (PC)'}
                    </button>
                  </div>
                </div>

                {/* Status do Robô Local Suno */}
                <div style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  background: isWorkerOnline ? '#f0fdf4' : '#fff7ed',
                  border: isWorkerOnline ? '1px solid #bbf7d0' : '1px solid #fed7aa',
                  fontSize: '0.8rem',
                  color: isWorkerOnline ? '#166534' : '#9a3412',
                  marginTop: '6px'
                }}>
                  <span style={{ fontSize: '1.2rem', lineHeight: 1 }}>{isWorkerOnline ? '🟢' : '⚪'}</span>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontWeight: '700' }}>
                          Robô Local (Suno.com no PC): {isWorkerOnline ? 'Online e Pronto' : 'Desconectado / Inativo'}
                        </span>
                        <span style={{
                          fontSize: '0.7rem',
                          fontWeight: '700',
                          background: sunoPrimaryProvider === 'suno_local' ? '#16a34a' : '#64748b',
                          color: '#ffffff',
                          padding: '1px 6px',
                          borderRadius: '4px'
                        }}>
                          {sunoPrimaryProvider === 'suno_local' ? 'LIGADO PARA CLIENTES' : 'DESLIGADO PARA CLIENTES'}
                        </span>
                      </div>
                    </div>

                    {isWorkerOnline ? (
                      <span style={{ display: 'block', fontSize: '0.74rem', color: '#15803d', marginTop: '2px' }}>
                        Host: <strong>{sunoWorkerHeartbeat?.hostname || 'PC'}</strong> · Visto em {new Date(sunoWorkerHeartbeat?.timestamp).toLocaleTimeString('pt-BR')}. Geração direta com sua conta Suno Pro/Premier.
                      </span>
                    ) : (
                      <span style={{ display: 'block', fontSize: '0.74rem', color: '#c2410c', marginTop: '2px' }}>
                        Para gerar pela sua assinatura, execute <code>iniciar-robo.bat</code> na pasta <code>local-worker</code>. Se estiver offline e o cliente criar uma música, o failover automático assumirá a Kie.ai após 3 min.
                      </span>
                    )}

                    {/* Controles de Ligar/Desligar e Teste */}
                    <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {sunoPrimaryProvider === 'suno_local' ? (
                        <button
                          type="button"
                          onClick={() => handleSalvarProvider('kie')}
                          disabled={salvandoProvider}
                          style={{
                            padding: '6px 12px',
                            borderRadius: '6px',
                            border: '1px solid #ef4444',
                            background: '#fee2e2',
                            color: '#b91c1c',
                            fontWeight: '700',
                            fontSize: '0.76rem',
                            cursor: salvandoProvider ? 'default' : 'pointer'
                          }}
                        >
                          ⏹️ Desligar Robô para Clientes (Voltar para Kie.ai)
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSalvarProvider('suno_local')}
                          disabled={salvandoProvider}
                          style={{
                            padding: '6px 12px',
                            borderRadius: '6px',
                            border: '1px solid #10b981',
                            background: '#d1fae5',
                            color: '#065f46',
                            fontWeight: '700',
                            fontSize: '0.76rem',
                            cursor: salvandoProvider ? 'default' : 'pointer'
                          }}
                        >
                          ▶️ Ligar Robô Local para Clientes
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleDispararTesteRobo}
                        disabled={testandoRobo}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '6px',
                          border: '1px solid #3b82f6',
                          background: '#eff6ff',
                          color: '#1d4ed8',
                          fontWeight: '700',
                          fontSize: '0.76rem',
                          cursor: testandoRobo ? 'default' : 'pointer'
                        }}
                      >
                        {testandoRobo ? '⏳ Executando Teste...' : '🧪 Testar Robô Agora (Sem Afetar Clientes)'}
                      </button>
                    </div>

                    {/* Feedback do Teste em Tempo Real */}
                    {(testeRoboStatus || testeRoboAudioUrl) && (
                      <div style={{
                        marginTop: '10px',
                        padding: '10px 12px',
                        borderRadius: '6px',
                        background: '#ffffff',
                        border: '1px solid #e2e8f0',
                        fontSize: '0.78rem'
                      }}>
                        <div style={{ color: '#1e293b', fontWeight: '600' }}>{testeRoboStatus}</div>
                        {testeRoboAudioUrl && (
                          <div style={{ marginTop: '8px' }}>
                            <audio controls src={testeRoboAudioUrl} style={{ width: '100%', height: '36px' }} />
                            <a
                              href={testeRoboAudioUrl}
                              target="_blank"
                              rel="noreferrer"
                              style={{ display: 'inline-block', marginTop: '4px', color: '#2563eb', fontSize: '0.72rem', textDecoration: 'underline' }}
                            >
                              Abrir arquivo MP3 no R2 ↗
                            </a>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {msgProvider && (
                  <span style={{ fontSize: '0.8rem', color: msgProvider.startsWith('✅') ? '#059669' : '#dc2626' }}>
                    {msgProvider}
                  </span>
                )}

                {/* Conta Efí Pix Ativa (alterna sem deploy entre Conta 1 e Conta 2) */}
                <div style={{
                  marginTop: '14px',
                  padding: '14px 16px',
                  borderRadius: '12px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                    <div>
                      <span style={{ fontSize: '0.88rem', fontWeight: '700', color: '#1e293b' }}>
                        💳 Conta Efí Pix Ativa
                      </span>
                      <span style={{ display: 'block', fontSize: '0.78rem', color: '#64748b' }}>
                        Escolha por qual conta Efí gerar os novos PIX. Se a selecionada falhar, a outra entra automaticamente como contingência.
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => handleSalvarEfiAccount('primary')}
                        disabled={salvandoEfiAccount}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          border: '1.5px solid ' + (efiPrimaryAccount === 'primary' ? '#059669' : '#cbd5e1'),
                          background: efiPrimaryAccount === 'primary' ? '#059669' : '#ffffff',
                          color: efiPrimaryAccount === 'primary' ? '#ffffff' : '#334155',
                          fontWeight: '700',
                          fontSize: '0.82rem',
                          cursor: salvandoEfiAccount ? 'default' : 'pointer'
                        }}
                      >
                        {efiPrimaryAccount === 'primary' ? '⭐ Conta 1 (EFI_*)' : 'Conta 1 (EFI_*)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSalvarEfiAccount('fallback')}
                        disabled={salvandoEfiAccount || !efiFallbackConfigured}
                        title={efiFallbackConfigured ? 'Usar Conta 2 para gerar os novos PIX' : 'Configure EFI_CONTA2_CLIENT_ID, EFI_CONTA2_CLIENT_SECRET e EFI_CONTA2_PIX_KEY no Cloudflare'}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          border: '1.5px solid ' + (efiPrimaryAccount === 'fallback' ? '#0284c7' : '#cbd5e1'),
                          background: efiPrimaryAccount === 'fallback' ? '#0284c7' : '#ffffff',
                          color: efiPrimaryAccount === 'fallback' ? '#ffffff' : (!efiFallbackConfigured ? '#94a3b8' : '#334155'),
                          fontWeight: '700',
                          fontSize: '0.82rem',
                          cursor: (salvandoEfiAccount || !efiFallbackConfigured) ? 'not-allowed' : 'pointer'
                        }}
                      >
                        {efiPrimaryAccount === 'fallback' ? '⭐ Conta 2 (EFI_CONTA2_*)' : 'Conta 2 (EFI_CONTA2_*)'}
                      </button>
                    </div>
                  </div>
                  {!efiFallbackConfigured && (
                    <span style={{ fontSize: '0.76rem', color: '#b45309' }}>
                      ⚠️ Conta 2 ainda não configurada no Cloudflare (`EFI_CONTA2_CLIENT_ID`, `EFI_CONTA2_CLIENT_SECRET`, `EFI_CONTA2_PIX_KEY`).
                    </span>
                  )}
                  {msgEfiAccount && (
                    <span style={{ fontSize: '0.8rem', color: msgEfiAccount.startsWith('✅') ? '#059669' : '#dc2626' }}>
                      {msgEfiAccount}
                    </span>
                  )}
                </div>

                {/* Card de Modo de Contingência (Geração via WhatsApp) */}
                <div
                  style={{
                    marginTop: '14px',
                    padding: '14px 16px',
                    borderRadius: '12px',
                    border: contingencyMode ? '2px solid #f59e0b' : '1px solid #e2e8f0',
                    background: contingencyMode ? '#fffbeb' : '#f8fafc',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '1.25rem' }}>{contingencyMode ? '🚨' : '🛡️'}</span>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '0.88rem', fontWeight: '800', color: '#1e293b' }}>
                            Modo Contingência (Geração via WhatsApp)
                          </span>
                          <span
                            style={{
                              fontSize: '0.72rem',
                              fontWeight: '700',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              background: contingencyMode ? '#fef3c7' : '#dcfce7',
                              color: contingencyMode ? '#b45309' : '#15803d',
                              border: contingencyMode ? '1px solid #fde68a' : '1px solid #bbf7d0',
                            }}
                          >
                            {contingencyMode ? 'ATIVADO' : 'DESATIVADO (Normal)'}
                          </span>
                        </div>
                        <span style={{ fontSize: '0.78rem', color: '#64748b', display: 'block', marginTop: '2px' }}>
                          Quando ativo (em caso de falha geral nas APIs), o cliente no <code>/criar</code> ao aprovar a letra é direcionado direto pro seu WhatsApp com a letra e estilo prontos para você gerar no Suno manual.
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleContingencia}
                      disabled={salvandoContingencia}
                      style={{
                        padding: '8px 16px',
                        borderRadius: '8px',
                        border: 'none',
                        background: contingencyMode ? '#dc2626' : '#f59e0b',
                        color: '#ffffff',
                        fontWeight: '700',
                        fontSize: '0.82rem',
                        cursor: salvandoContingencia ? 'default' : 'pointer'
                      }}
                    >
                      {salvandoContingencia ? 'Salvando...' : (contingencyMode ? 'Desativar Contingência' : '🚨 Ativar Contingência')}
                    </button>
                  </div>
                  {msgContingencia && (
                    <span style={{ fontSize: '0.8rem', color: msgContingencia.startsWith('✅') ? '#059669' : '#dc2626' }}>
                      {msgContingencia}
                    </span>
                  )}
                </div>

                {/* Card de Acesso ao Laboratório de Voz */}
                <div
                  style={{
                    marginTop: '14px',
                    padding: '14px 16px',
                    borderRadius: '12px',
                    border: '1px solid #38bdf8',
                    background: '#f0f9ff',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '12px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '1.25rem' }}>🎤</span>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '0.88rem', fontWeight: '800', color: '#0369a1' }}>
                          Laboratório de Voz (Custom Voice / Suno)
                        </span>
                        <span style={{ fontSize: '0.72rem', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', background: '#e0f2fe', color: '#0284c7', border: '1px solid #bae6fd' }}>
                          BETA NOVO
                        </span>
                      </div>
                      <span style={{ fontSize: '0.78rem', color: '#475569', display: 'block', marginTop: '2px' }}>
                        Clone sua voz direto pelo microfone do celular e gere músicas personalizadas para testar a qualidade.
                      </span>
                    </div>
                  </div>
                  <Link
                    href="/admin/voz"
                    style={{
                      padding: '8px 16px',
                      borderRadius: '8px',
                      background: '#0284c7',
                      color: '#ffffff',
                      fontWeight: '700',
                      fontSize: '0.82rem',
                      textDecoration: 'none',
                      display: 'inline-block'
                    }}
                  >
                    Abrir Laboratório de Teste ➔
                  </Link>
                </div>
              </div>

            </div>
          ) : activeTab === 'ORDERS' ? (
            <div>
              <Link
                href="/admin/atendimento"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '12px 16px', marginBottom: '14px', borderRadius: '12px', background: '#0f172a', color: '#ffffff', textDecoration: 'none', fontWeight: 700, fontSize: '0.9rem' }}
              >
                <span>📱 App de Atendimento — achar pedido e mandar as músicas pelo celular</span>
                <span style={{ color: '#22c55e', whiteSpace: 'nowrap' }}>Abrir ➔</span>
              </Link>
              <FaturamentoCards dateFrom={dateFrom} dateTo={dateTo} reloadTrigger={reloadTrigger} onResumo={setResumo} />

              <RegerarFalhas />
              <AjustesParados />

              {/* Funil de conversão e abandono por etapa com filtros rápidos por clique */}
              <FunilStatusCards
                orders={orders}
                resumo={resumo?.funil || null}
                dateFrom={dateFrom}
                dateTo={dateTo}
                reloadTrigger={reloadTrigger}
                activeProductionFilter={productionStatusFilter}
                onSelectProductionFilter={(st) => setProductionStatusFilter(st)}
                activePaymentFilter={paymentStatusFilter}
                onSelectPaymentFilter={(st) => setPaymentStatusFilter(st)}
              />

              {/* Tabela por dia, mapa de calor por horário e mapa por estado moraram aqui até
                  12/09/2026 — pedido do dono pra ficarem em /admin/dashboard junto do resto da
                  análise (esta página é pra navegar PEDIDOS, não pra ser o painel de métricas). */}

              {/* Filtros e Barra de Ações em Massa */}
              <div style={{ marginTop: '24px' }}>
                {/* Painel Unificado de Filtros e Busca — Clean & Executivo */}
                <div style={{
                  backgroundColor: '#ffffff',
                  borderRadius: '16px',
                  border: '1px solid #e2e8f0',
                  padding: '16px 20px',
                  marginBottom: '20px',
                  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.03)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                }}>
                  {/* Linha 1: Busca Rápida + Abas de Status do Pedido + Toggle de Mercado */}
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                  }}>
                    {/* Input de Busca */}
                    <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: '440px' }}>
                      <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', pointerEvents: 'none' }} />
                      <input
                        id="admin-search"
                        type="text"
                        placeholder="Buscar telefone, nome ou código..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '9px 34px 9px 36px',
                          borderRadius: '10px',
                          border: '1.5px solid #e2e8f0',
                          fontSize: '0.88rem',
                          color: '#0f172a',
                          outline: 'none',
                          boxSizing: 'border-box',
                          backgroundColor: '#f8fafc',
                          transition: 'border-color 0.15s ease',
                        }}
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.9rem', color: '#94a3b8', lineHeight: 1 }}
                          title="Limpar busca"
                        >
                          ✕
                        </button>
                      )}
                    </div>

                    {/* Datas & Atalhos Rápidos */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'inline-flex', gap: '3px', background: '#f1f5f9', padding: '2px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                          <button
                            type="button"
                            onClick={() => { const t = todayLocalStr(); setDateFrom(t); setDateTo(t); }}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '4px',
                              fontSize: '0.74rem',
                              fontWeight: (dateFrom === todayLocalStr() && (dateTo === todayLocalStr() || !dateTo)) ? '700' : '500',
                              backgroundColor: (dateFrom === todayLocalStr() && (dateTo === todayLocalStr() || !dateTo)) ? '#0f172a' : 'transparent',
                              color: (dateFrom === todayLocalStr() && (dateTo === todayLocalStr() || !dateTo)) ? '#ffffff' : '#475569',
                              border: 'none',
                              cursor: 'pointer',
                            }}
                            title="Filtrar pedidos de hoje"
                          >
                            Hoje
                          </button>
                          <button
                            type="button"
                            onClick={() => { const y = yesterdayLocalStr(); setDateFrom(y); setDateTo(y); }}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '4px',
                              fontSize: '0.74rem',
                              fontWeight: (dateFrom === yesterdayLocalStr() && (dateTo === yesterdayLocalStr() || !dateTo)) ? '700' : '500',
                              backgroundColor: (dateFrom === yesterdayLocalStr() && (dateTo === yesterdayLocalStr() || !dateTo)) ? '#0f172a' : 'transparent',
                              color: (dateFrom === yesterdayLocalStr() && (dateTo === yesterdayLocalStr() || !dateTo)) ? '#ffffff' : '#475569',
                              border: 'none',
                              cursor: 'pointer',
                            }}
                            title="Filtrar pedidos de ontem"
                          >
                            Ontem
                          </button>
                          <button
                            type="button"
                            onClick={() => { setDateFrom(daysAgoLocalStr(7)); setDateTo(todayLocalStr()); }}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '4px',
                              fontSize: '0.74rem',
                              fontWeight: (dateFrom === daysAgoLocalStr(7) && dateTo === todayLocalStr()) ? '700' : '500',
                              backgroundColor: (dateFrom === daysAgoLocalStr(7) && dateTo === todayLocalStr()) ? '#0f172a' : 'transparent',
                              color: (dateFrom === daysAgoLocalStr(7) && dateTo === todayLocalStr()) ? '#ffffff' : '#475569',
                              border: 'none',
                              cursor: 'pointer',
                            }}
                            title="Últimos 7 dias"
                          >
                            7D
                          </button>
                          <button
                            type="button"
                            onClick={() => { setDateFrom(firstDayOfMonthLocalStr()); setDateTo(todayLocalStr()); }}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '4px',
                              fontSize: '0.74rem',
                              fontWeight: (dateFrom === firstDayOfMonthLocalStr() && dateTo === todayLocalStr()) ? '700' : '500',
                              backgroundColor: (dateFrom === firstDayOfMonthLocalStr() && dateTo === todayLocalStr()) ? '#0f172a' : 'transparent',
                              color: (dateFrom === firstDayOfMonthLocalStr() && dateTo === todayLocalStr()) ? '#ffffff' : '#475569',
                              border: 'none',
                              cursor: 'pointer',
                            }}
                            title="Este mês"
                          >
                            Mês
                          </button>
                          <button
                            type="button"
                            onClick={() => { setDateFrom(''); setDateTo(''); }}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '4px',
                              fontSize: '0.74rem',
                              fontWeight: (!dateFrom && !dateTo) ? '700' : '500',
                              backgroundColor: (!dateFrom && !dateTo) ? '#0f172a' : 'transparent',
                              color: (!dateFrom && !dateTo) ? '#ffffff' : '#475569',
                              border: 'none',
                              cursor: 'pointer',
                            }}
                            title="Todos os pedidos"
                          >
                            Todos
                          </button>
                        </div>

                        <input
                          id="admin-date-from"
                          type="date"
                          value={dateFrom}
                          onChange={(e) => setDateFrom(e.target.value)}
                          aria-label="Data inicial"
                          style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.78rem', color: '#0f172a', backgroundColor: '#f8fafc' }}
                        />
                        <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>a</span>
                        <input
                          id="admin-date-to"
                          type="date"
                          value={dateTo}
                          onChange={(e) => setDateTo(e.target.value)}
                          aria-label="Data final"
                          style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.78rem', color: '#0f172a', backgroundColor: '#f8fafc' }}
                        />
                        {(dateFrom || dateTo) && (
                          <button
                            type="button"
                            onClick={() => { setDateFrom(''); setDateTo(''); }}
                            style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#f8fafc', color: '#ef4444', fontSize: '0.75rem', cursor: 'pointer', fontWeight: 600 }}
                            title="Limpar datas e ver todos"
                          >
                            ✕
                          </button>
                        )}
                      </div>

                      {/* Tipo de Geração: Principal vs Bônus vs Todas */}
                      <select
                        id="admin-generation-type"
                        value={generationTypeFilter}
                        onChange={(e) => setGenerationTypeFilter(e.target.value)}
                        aria-label="Tipo de geração"
                        style={{
                          padding: '5px 8px',
                          borderRadius: '6px',
                          border: '1px solid #cbd5e1',
                          fontSize: '0.78rem',
                          color: generationTypeFilter === 'BONUS' ? '#7c3aed' : generationTypeFilter === 'ALL' ? '#0284c7' : '#0f172a',
                          backgroundColor: generationTypeFilter === 'BONUS' ? '#f5f3ff' : generationTypeFilter === 'ALL' ? '#f0f9ff' : '#f8fafc',
                          fontWeight: generationTypeFilter !== 'MAIN' ? '700' : '500'
                        }}
                      >
                        <option value="MAIN">🎵 Principal</option>
                        <option value="BONUS">🎁 Bônus (2ª Geração)</option>
                        <option value="ALL">✨ Todas (Principal + Bônus)</option>
                      </select>

                      <button
                      type="button"
                      onClick={() => setMaisFiltros(v => !v)}
                      aria-expanded={maisFiltros}
                      style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '5px 12px', fontSize: '0.78rem', fontWeight: 700, color: '#475569', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                    >
                      <SlidersHorizontal size={14} aria-hidden="true" />
                      {maisFiltros ? 'Menos filtros' : 'Mais filtros'}
                    </button>

                    
                  </div>

                  {/* Filtros menos usados: recolhidos por padrão */}
                  {maisFiltros && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', borderTop: '1px solid #f1f5f9', paddingTop: '12px' }}>
{/* Segmented Control: Status do Pedido */}
                    <div style={{
                      display: 'inline-flex',
                      backgroundColor: '#f1f5f9',
                      padding: '3px',
                      borderRadius: '10px',
                      gap: '2px',
                      flexWrap: 'wrap',
                    }}>
                      {[
                        { id: 'ALL', label: 'Todos', count: contar('ALL') },
                        { id: 'NEW', label: 'Novos', count: contar('NEW') },
                        { id: 'PRODUCTION', label: 'Em Produção', count: contar('PRODUCTION') },
                        { id: 'FINISHED', label: 'Finalizados', count: contar('FINISHED') },
                      ].map(item => {
                        const isCurrent = filter === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setFilter(item.id)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              fontSize: '0.8rem',
                              fontWeight: isCurrent ? '700' : '600',
                              border: 'none',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              backgroundColor: isCurrent ? '#ffffff' : 'transparent',
                              color: isCurrent ? '#0f172a' : '#64748b',
                              boxShadow: isCurrent ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            <span>{item.label}</span>
                            <span style={{
                              fontSize: '0.7rem',
                              padding: '1px 6px',
                              borderRadius: '999px',
                              backgroundColor: isCurrent ? '#f1f5f9' : 'rgba(0,0,0,0.04)',
                              color: isCurrent ? '#0f172a' : '#64748b',
                              fontWeight: '700',
                            }}>
                              {item.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Segmented Control: Mercado / País */}
                    <div style={{
                      display: 'inline-flex',
                      backgroundColor: '#f1f5f9',
                      padding: '3px',
                      borderRadius: '10px',
                      gap: '2px',
                    }}>
                      {[
                        { id: 'ALL', label: '🌐 Todos', count: contarPais('ALL') },
                        { id: 'BR', label: '🇧🇷 Brasil', count: contarPais('BR') },
                        { id: 'US', label: '🇺🇸 EUA', count: contarPais('US') },
                      ].map(item => {
                        const isCurrent = countryFilter === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setCountryFilter(item.id)}
                            style={{
                              padding: '6px 10px',
                              borderRadius: '8px',
                              fontSize: '0.78rem',
                              fontWeight: isCurrent ? '700' : '600',
                              border: 'none',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              backgroundColor: isCurrent ? '#ffffff' : 'transparent',
                              color: isCurrent ? '#0f172a' : '#64748b',
                              boxShadow: isCurrent ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            <span>{item.label}</span>
                            <span style={{ fontSize: '0.68rem', opacity: 0.75 }}>({item.count})</span>
                          </button>
                        );
                      })}
                    </div>
                  {/* Pílulas de Tipo de Venda */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.74rem', fontWeight: '700', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.04em', marginRight: '4px' }}>
                        Canal:
                      </span>
                      {[
                        { id: 'ALL', label: 'Todas' },
                        { id: 'MUSIC', label: 'Música' },
                        { id: 'VIDEO', label: 'Vídeo' },
                        { id: 'CARD', label: 'Cartão' },
                        { id: 'PIX', label: 'PIX' },
                        { id: 'PIX_COPIADO', label: 'PIX não pago' },
                      ].map(item => {
                        const isCurrent = purchaseTypeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setPurchaseTypeTab(item.id)}
                            style={{
                              padding: '4px 10px',
                              borderRadius: '6px',
                              fontSize: '0.76rem',
                              fontWeight: isCurrent ? '700' : '500',
                              border: isCurrent ? '1px solid #cbd5e1' : '1px solid transparent',
                              cursor: 'pointer',
                              backgroundColor: isCurrent ? '#e2e8f0' : 'transparent',
                              color: isCurrent ? '#0f172a' : '#64748b',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Status Pagamento */}
                      <select
                        id="admin-payment-status"
                        value={paymentStatusFilter}
                        onChange={(e) => setPaymentStatusFilter(e.target.value)}
                        aria-label="Status pagamento"
                        style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.78rem', color: '#0f172a', backgroundColor: '#f8fafc' }}
                      >
                        <option value="ALL">Pagamento: Todos</option>
                        <option value="AGUARDANDO_PAGAMENTO">Aguardando</option>
                        <option value="PAGAMENTO_APROVADO">Pago</option>
                        <option value="RECUSADO">Recusado</option>
                      </select>

                      {/* Status Produção */}
                      <select
                        id="admin-production-status"
                        value={productionStatusFilter}
                        onChange={(e) => setProductionStatusFilter(e.target.value)}
                        aria-label="Status produção"
                        style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.78rem', color: '#0f172a', backgroundColor: '#f8fafc' }}
                      >
                        <option value="ALL">Produção: A partir da Letra</option>
                        <option value="TODOS_INCLUINDO_RASCUNHOS">Todos (com rascunhos)</option>
                        <option value="ETAPA_1">Etapa 1 (Pessoa)</option>
                        <option value="ETAPA_2">Etapa 2 (História)</option>
                        <option value="ETAPA_3">Etapa 3 (Som)</option>
                        <option value="ETAPA_4">Etapa 4 (Revisão)</option>
                        <option value="LETRA_GERADA">Letra gerada</option>
                        <option value="LETRA_APROVADA">Letra aprovada</option>
                        <option value="EM_PRODUCAO">Em produção</option>
                        <option value="VERSOES_EM_PRODUCAO">Versões em produção</option>
                        <option value="AUDIO_GERADO">Áudio gerado</option>
                        <option value="FINALIZADO">Finalizado</option>
                        <option value="ENTREGUE">Entregue</option>
                      </select>

                      {/* Provedor */}
                      <select
                        id="admin-provider-filter"
                        value={providerFilter}
                        onChange={(e) => setProviderFilter(e.target.value)}
                        aria-label="Provedor IA"
                        style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.78rem', color: '#0f172a', backgroundColor: '#f8fafc' }}
                      >
                        <option value="ALL">IA: Todas</option>
                        <option value="suno_local">🖥️ Robô PC</option>
                        <option value="kie">🟣 Kie.ai</option>
                        <option value="unifically">🌐 Unifically</option>
                        <option value="salpx">🟢 Salpx</option>
                      </select>

                      {/* Ordenação */}
                      <select
                        id="admin-sort-by"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value)}
                        aria-label="Ordenar por"
                        style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.78rem', color: '#0f172a', backgroundColor: '#f8fafc' }}
                      >
                        <option value="createdAt_desc">Data (Recentes)</option>
                        <option value="createdAt_asc">Data (Antigos)</option>
                        <option value="paidAt_desc">Pago (Recentes)</option>
                        <option value="paidAt_asc">Pago (Antigos)</option>
                      </select>
                  </div>
                  )}
                </div>

                {/* Banner Flutuante de Ações em Massa */}
                {selectedOrderIds.length > 0 && (
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    background: '#fef2f2',
                    border: '1.5px solid #fecaca',
                    padding: '10px 18px',
                    borderRadius: '12px',
                    marginBottom: '16px',
                    boxShadow: '0 2px 8px rgba(220, 38, 38, 0.08)',
                  }}>
                    <span style={{ fontSize: '0.88rem', color: '#991b1b', fontWeight: '700' }}>
                      ⚠️ {selectedOrderIds.length} solicitação(ões) selecionada(s)
                    </span>
                    <button
                      type="button"
                      onClick={handleDeleteSelectedOrders}
                      disabled={deletingOrders}
                      style={{
                        padding: '8px 16px',
                        background: '#dc2626',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '8px',
                        fontWeight: '700',
                        fontSize: '0.84rem',
                        cursor: deletingOrders ? 'default' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        boxShadow: '0 2px 6px rgba(220, 38, 38, 0.3)',
                      }}
                    >
                      <Trash2 size={14} />
                      <span>{deletingOrders ? 'Excluindo...' : 'Excluir Selecionados'}</span>
                    </button>
                  </div>
                )}

                {erroPedidos ? (
                  <div role="alert" style={{ margin: '0 0 12px', padding: '10px 14px', borderRadius: 10, background: '#fef2f2', color: '#b91c1c', fontSize: '0.88rem', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    {erroPedidos}
                    <button type="button" onClick={() => setReloadTrigger((n) => n + 1)} style={{ border: '1px solid #fecaca', background: '#fff', borderRadius: 8, padding: '6px 10px', color: '#b91c1c', fontWeight: 700, cursor: 'pointer' }}>Tentar agora</button>
                  </div>
                ) : null}
                {loadingOrders ? (
                  <div style={styles.loadingOrders}>
                    <div style={styles.spinner} />
                    <p style={{ marginTop: '16px', color: '#475569' }}>Carregando listagem de solicitações...</p>
                  </div>
                ) : filteredOrders.length === 0 ? (
                  <div style={styles.emptyState}>
                    <span style={{ fontSize: '2.5rem' }}>📭</span>
                    <h4 style={{ color: '#0f172a', fontSize: '1.2rem', marginTop: '8px' }}>Nenhuma solicitação encontrada</h4>
                    <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '4px' }}>Nenhum registro se enquadra no filtro selecionado.</p>
                  </div>
                ) : (
                  <div style={styles.tableCard} className="admin-orders-card">
                    <table style={styles.table} className="admin-orders-table">
                      <thead>
                        <tr style={styles.thRow}>
                          <th style={styles.th}>Cliente</th>
                          <th style={styles.th}>Pedido</th>
                          <th style={styles.th}>Valor</th>
                          <th style={styles.th}>Produção</th>
                          <th style={styles.th}>Pago em</th>
                          <th style={{ ...styles.th, width: '44px', textAlign: 'center' }} aria-label="Excluir" />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredOrders.map((o) => {
                          const isSelected = selectedOrderIds.includes(o.id);
                          const isPaid = o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO';
                          return (
                            <tr
                              key={o.id}
                              className="admin-order-row"
                              onClick={() => {
                                if (typeof window !== 'undefined') {
                                  sessionStorage.setItem('ns_admin_scroll_pos', String(window.scrollY || window.pageYOffset || 0));
                                }
                                router.push(`/admin/pedidos/${o.id}`);
                              }}
                              title="Clique para abrir detalhes do pedido"
                              style={{
                                ...styles.tr,
                                backgroundColor: isSelected ? '#f1f5f9' : isPaid ? '#f0fdf4' : '#ffffff',
                              }}
                            >
                              <td style={styles.td} className="col-cliente">
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                  {/* Indicadores na ordem: Pago ou não -> Origem -> Copiou Pix -> Ouviu prévia */}
                                  <div
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      padding: '3px 6px',
                                      backgroundColor: '#f8fafc',
                                      borderRadius: '8px',
                                      border: '1px solid #e2e8f0',
                                      flexShrink: 0,
                                    }}
                                  >
                                    {/* 1. Ícone de pago ou não */}
                                    {(() => {
                                      const isPaid = o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO';
                                      return isPaid ? (
                                        <span
                                          title={o.paidAt ? `Pago em ${formatDateWithTime(o.paidAt)}` : 'Pagamento Aprovado'}
                                          style={{ fontSize: '0.9rem', cursor: 'help', lineHeight: 1 }}
                                        >
                                          ✅
                                        </span>
                                      ) : (
                                        <span
                                          title="Aguardando Pagamento"
                                          style={{ fontSize: '0.9rem', cursor: 'help', opacity: 0.35, lineHeight: 1 }}
                                        >
                                          ⏳
                                        </span>
                                      );
                                    })()}

                                    {/* 2. Ícone de onde veio o cliente (Facebook, TikTok, etc.) */}
                                    <PlatformIcon order={o} size={15} />

                                    {/* 2.5 Método de Pagamento: ⚡ PIX ou 💳 Cartão */}
                                    {(() => {
                                      const isPaid = o.paymentStatus === 'PAGAMENTO_APROVADO' || o.paymentStatus === 'PAGO' || o.paidAt || o.videoAddonPaid || o.cartaAddonPaid || o.playbackAddonPaid;
                                      if (!isPaid) return null;
                                      const isCard = isStripePayment(o);
                                      if (isCard) {
                                        const payout = getPayoutStatus(o.paidAt || o.videoPaidAt || o.createdAt);
                                        const releaseText = payout.isReleased ? 'Liberado (D+30 concluído)' : `Bloqueado (libera em ~${payout.daysRemaining} dias)`;
                                        return (
                                          <span
                                            title={`💳 Cartão de Crédito (Stripe)\nTaxa deduzida: 3,99% + R$ 0,39\nRepasse: ${releaseText}`}
                                            style={{
                                              fontSize: '0.7rem',
                                              padding: '2px 5px',
                                              borderRadius: '5px',
                                              backgroundColor: '#f3e8ff',
                                              color: '#7c3aed',
                                              border: '1px solid #d8b4fe',
                                              fontWeight: '700',
                                              cursor: 'help',
                                              display: 'inline-flex',
                                              alignItems: 'center',
                                              gap: '2px',
                                              lineHeight: 1,
                                              whiteSpace: 'nowrap',
                                            }}
                                          >
                                            💳 Cartão
                                          </span>
                                        );
                                      }
                                      return (
                                        <span
                                          title="⚡ Pago via PIX (Efí Bank) - Repasse Imediato (D+0)"
                                          style={{
                                            fontSize: '0.7rem',
                                            padding: '2px 5px',
                                            borderRadius: '5px',
                                            backgroundColor: '#ccfbf1',
                                            color: '#0f766e',
                                            border: '1px solid #99f6e4',
                                            fontWeight: '700',
                                            cursor: 'help',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '2px',
                                            lineHeight: 1,
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          ⚡ PIX
                                        </span>
                                      );
                                    })()}

                                    {/* 3. Se copiou o código Pix */}
                                    {(() => {
                                      const pixCopied = o.pixCopiedAt || o.extras?.pixCopiedAt || (hasOrderGeneratedPix(o) ? (o.pixGeneratedAt || o.extras?.pixGeneratedAt || true) : null);
                                      return pixCopied ? (
                                        <span
                                          title={typeof pixCopied === 'string' ? `Copiou o código Pix em ${new Date(pixCopied).toLocaleString('pt-BR')}` : 'Copiou/Gerou o código Pix'}
                                          style={{ fontSize: '0.85rem', cursor: 'help', lineHeight: 1 }}
                                        >
                                          📋
                                        </span>
                                      ) : (
                                        <span
                                          title="Ainda não copiou o Pix"
                                          style={{ fontSize: '0.85rem', cursor: 'help', opacity: 0.25, lineHeight: 1 }}
                                        >
                                          📋
                                        </span>
                                      );
                                    })()}

                                    {/* 4. Se ouviu a prévia */}
                                    <span
                                      title={o.previewListenedAt ? `Ouviu a prévia em ${new Date(o.previewListenedAt).toLocaleString('pt-BR')}` : 'Ainda não deu play na prévia'}
                                      style={{ fontSize: '0.85rem', cursor: 'help', opacity: o.previewListenedAt ? 1 : 0.25, lineHeight: 1 }}
                                    >
                                      🎧
                                    </span>
                                  </div>

                                  {/* Contato do cliente */}
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: '700', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '220px' }}>
                                      {o.customerName || 'Cliente'}
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                                      {o.customerPhone ? (
                                        <a
                                          href={`https://wa.me/${formatToWhatsAppNumber(o.customerPhone)}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          title="Abrir conversa no WhatsApp"
                                          style={{ fontSize: '0.8rem', color: '#25D366', fontWeight: '600', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }}
                                        >
                                          📲 {o.customerPhone}
                                        </a>
                                      ) : (
                                        <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '500' }}>N/A</span>
                                      )}
                                      {(() => {
                                        const digits = String(o.customerPhone || '').replace(/\D/g, '');
                                        const count = digits ? phoneOrderCounts[digits] : 0;
                                        return count > 1 ? (
                                          <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); filtrarPorTelefone(o.customerPhone); }}
                                            title="Ver só os pedidos deste telefone"
                                            style={{ fontSize: '0.68rem', fontWeight: '700', color: '#7c3aed', backgroundColor: '#f3e8ff', padding: '1px 6px', borderRadius: '999px', whiteSpace: 'nowrap', border: '1px solid #e9d5ff', cursor: 'pointer', fontFamily: 'inherit' }}
                                          >
                                            {count}x cliente ›
                                          </button>
                                        ) : null;
                                      })()}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td style={{ ...styles.td, fontWeight: '700', color: '#0f172a' }} className="col-codigo">
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}>
                                  {isUSOrder(o) ? (
                                    <span
                                      title="Pedido dos Estados Unidos (us.nsmusic.ia.br)"
                                      style={{
                                        fontSize: '0.68rem',
                                        fontWeight: '800',
                                        backgroundColor: '#eff6ff',
                                        color: '#1d4ed8',
                                        border: '1px solid #bfdbfe',
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '2px',
                                        lineHeight: 1.2
                                      }}
                                    >
                                      🇺🇸 EUA
                                    </span>
                                  ) : (
                                    <span
                                      title="Pedido do Brasil (nsmusic.ia.br)"
                                      style={{
                                        fontSize: '0.68rem',
                                        fontWeight: '800',
                                        backgroundColor: '#f0fdf4',
                                        color: '#166534',
                                        border: '1px solid #bbf7d0',
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '2px',
                                        lineHeight: 1.2
                                      }}
                                    >
                                      🇧🇷 BR
                                    </span>
                                  )}
                                  <span>{o.orderNumber || o.id.substring(0, 8)}</span>
                                  {isBonusOrder(o) && (
                                    <span
                                      title={o.parentOrderId ? `Geração Bônus (Pedido Pai: ${o.parentOrderId})` : 'Geração Bônus / 2ª Geração'}
                                      style={{
                                        fontSize: '0.68rem',
                                        fontWeight: '800',
                                        backgroundColor: '#f5f3ff',
                                        color: '#7c3aed',
                                        border: '1px solid #ddd6fe',
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '2px',
                                        lineHeight: 1.2
                                      }}
                                    >
                                      🎁 Bônus
                                    </span>
                                  )}
                                </div>
                                <div className="col-data" style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: '500', marginTop: '3px', whiteSpace: 'nowrap' }}>
                                  🕒 {formatDateWithTime(o.createdAt)}
                                </div>
                              </td>
                              <td style={{ ...styles.td, fontWeight: '700' }} className="col-valor">
                                {(() => {
                                  const { items, total, isUS } = getOrderProductBreakdown(o);
                                  if (items.length === 0) return <span style={{ color: '#94a3b8', fontWeight: '500', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>Não pago</span>;
                                  const isExpanded = expandedValueRows.has(o.id);
                                  const isCard = isStripePayment(o) || isUS;
                                  const isUs = Boolean(isUS || isUSOrder(o));
                                  const fee = isUs ? (total * 0.029 + 0.30) : (isCard ? calculateStripeFee(total) : 0);
                                  const net = isUs ? Math.max(0, total - fee) : (isCard ? calculateStripeNet(total) : total);
                                  const payout = isCard ? getPayoutStatus(o.paidAt || o.videoPaidAt || o.createdAt) : null;
                                  const formattedValue = isUs ? `$ ${total.toFixed(2)} USD` : formatBrl(total);
                                  const formattedNet = isUs ? `$ ${net.toFixed(2)} USD` : formatBrl(net);
                                  const formattedFee = isUs ? `$ ${fee.toFixed(2)}` : formatBrl(fee);
                                  return (
                                    <div>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          toggleValueExpanded(o.id);
                                        }}
                                        title={isExpanded ? 'Ocultar produtos confirmados' : 'Ver produtos confirmados'}
                                        style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#059669', fontWeight: '700', fontSize: 'inherit', fontFamily: 'inherit' }}
                                      >
                                        {formattedValue}
                                        {isCard && (
                                          <span style={{ fontSize: '0.68rem', color: '#7c3aed', backgroundColor: '#f3e8ff', padding: '1px 5px', borderRadius: '4px', border: '1px solid #d8b4fe', marginLeft: '4px', whiteSpace: 'nowrap' }}>
                                            Líq: {formattedNet}
                                          </span>
                                        )}
                                        {items.length > 1 && (
                                          <span style={{ fontSize: '0.7rem', color: '#64748b' }}>{isExpanded ? '▲' : '▼'}</span>
                                        )}
                                      </button>
                                      {isCard && (
                                        <div style={{ fontSize: '0.67rem', color: '#64748b', fontWeight: '500', marginTop: '2px', lineHeight: 1.2 }}>
                                          <span>Taxa: -{formattedFee}</span>
                                          <span style={{ marginLeft: '4px', color: payout?.isReleased ? '#059669' : '#d97706', fontWeight: '600' }}>
                                            {payout?.isReleased ? '• ✅ Liberado' : `• ⏳ Bloq. (~${payout?.daysRemaining || 30}d)`}
                                          </span>
                                        </div>
                                      )}
                                      {isExpanded && items.length > 1 && (
                                        <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                          {items.map((item) => (
                                            <span key={item.label} style={{ fontSize: '0.7rem', fontWeight: '600', color: '#334155', whiteSpace: 'nowrap' }}>
                                              {item.label}: {isUs ? `$ ${item.amount.toFixed(2)}` : formatBrl(item.amount)}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>
                              <td style={styles.td} className="col-status">
                                <div className="col-status-chips" style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                                  <span style={{ ...styles.statusBadge, border: `1px solid ${getStatusBadgeColor(o.productionStatus)}44`, color: getStatusBadgeColor(o.productionStatus), backgroundColor: `${getStatusBadgeColor(o.productionStatus)}10` }}>
                                    {o.productionStatus || 'PENDENTE'}
                                  </span>
                                  {o.secondGeneration?.hasAudio || (o.secondOrderCreated && !o.secondOrderDraft) ? (
                                    <span title="Cliente gerou a 2ª música (4 faixas disponíveis no pedido)" style={{ fontSize: '0.7rem', fontWeight: '800', color: '#15803d', backgroundColor: '#dcfce7', padding: '1px 6px', borderRadius: '6px', border: '1px solid #bbf7d0', display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }}>
                                      🎵 2ª Música: Gerada
                                    </span>
                                  ) : (o.secondGeneration?.isGenerating || o.secondOrderGenerating) ? (
                                    <span title="2ª música está sendo gerada pelo estúdio" style={{ fontSize: '0.7rem', fontWeight: '800', color: '#7e22ce', backgroundColor: '#f3e8ff', padding: '1px 6px', borderRadius: '6px', border: '1px solid #ddd6fe', display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }}>
                                      ⏳ 2ª Música: Gerando
                                    </span>
                                  ) : (o.secondGeneration?.isDraft || o.secondOrderDraft) ? (
                                    <span title="Cliente iniciou o rascunho da 2ª música mas ainda não gerou o áudio" style={{ fontSize: '0.7rem', fontWeight: '700', color: '#0369a1', backgroundColor: '#e0f2fe', padding: '1px 6px', borderRadius: '6px', border: '1px solid #bae6fd', display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }}>
                                      📝 2ª Música: Rascunho
                                    </span>
                                  ) : (o.paymentStatus === 'PAGO' || o.paymentStatus === 'PAGAMENTO_APROVADO') ? (
                                    <span title="Cliente tem direito à 2ª geração grátis, mas ainda não gerou" style={{ fontSize: '0.7rem', fontWeight: '700', color: '#92400e', backgroundColor: '#fef3c7', padding: '1px 6px', borderRadius: '6px', border: '1px solid #fde68a', display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }}>
                                      ⏳ 2ª Música: Pendente
                                    </span>
                                  ) : null}
                                  {o.sunoProvider === 'suno_local' && (
                                    <span title="Música gerada pelo seu Robô Local (Suno PC) - Custo R$ 0,00" style={{ fontSize: '0.7rem', fontWeight: '700', color: '#0369a1', backgroundColor: '#e0f2fe', padding: '1px 6px', borderRadius: '6px', border: '1px solid #bae6fd', display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }}>
                                      🖥️ Robô PC
                                    </span>
                                  )}
                                  {o.sunoProvider === 'kie' && (
                                    <span title="Música gerada pela Kie.ai API - Custo ~R$ 0,33" style={{ fontSize: '0.7rem', fontWeight: '700', color: '#6d28d9', backgroundColor: '#f5f3ff', padding: '1px 6px', borderRadius: '6px', border: '1px solid #ddd6fe', display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }}>
                                      🟣 Kie.ai
                                    </span>
                                  )}
                                  {o.sunoProvider === 'unifically' && (
                                    <span title="Música gerada pela Unifically" style={{ fontSize: '0.7rem', fontWeight: '700', color: '#0f766e', backgroundColor: '#f0fdfa', padding: '1px 6px', borderRadius: '6px', border: '1px solid #ccfbf1', display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }}>
                                      🌐 Unifically
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td style={{ ...styles.td, fontSize: '0.78rem', color: o.paidAt ? '#059669' : '#94a3b8', fontWeight: '600', whiteSpace: 'nowrap' }} className={`col-pago${o.paidAt ? '' : ' col-vazio'}`}>
                                {o.paidAt ? `💰 ${formatDateWithTime(o.paidAt)}` : '—'}
                              </td>
                              <td style={{ ...styles.td, textAlign: 'center', width: '44px' }} className="col-acao">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSingleOrder(o.id, o.orderNumber);
                                  }}
                                  title="Excluir Solicitação"
                                  style={styles.deleteSingleBtn}
                                >
                                  🗑️
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {!loadingOrders && filteredOrders.length > 0 && (
                  <div className="admin-orders-mobile">
                    {filteredOrders.map((o) => (
                      <PedidoCardMobile
                        key={o.id}
                        order={o}
                        breakdown={getOrderProductBreakdown(o)}
                        statusColor={getStatusBadgeColor(o.productionStatus)}
                        clientCount={(() => { const d = String(o.customerPhone || '').replace(/\D/g, ''); return d ? phoneOrderCounts[d] || 0 : 0; })()}
                        selected={selectedOrderIds.includes(o.id)}
                        onOpen={() => {
                          if (typeof window !== 'undefined') {
                            sessionStorage.setItem('ns_admin_scroll_pos', String(window.scrollY || window.pageYOffset || 0));
                          }
                          router.push(`/admin/pedidos/${o.id}`);
                        }}
                        onDelete={() => handleDeleteSingleOrder(o.id, o.orderNumber)}
                        onFilterPhone={() => filtrarPorTelefone(o.customerPhone)}
                        pixCopiado={o.pixCopiedAt || o.extras?.pixCopiedAt || (hasOrderGeneratedPix(o) ? (o.pixGeneratedAt || o.extras?.pixGeneratedAt || true) : null)}
                      />
                    ))}
                  </div>
                )}

                {hasMoreOrders && (
                  <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', padding: '20px 0' }}>
                    <button
                      type="button"
                      onClick={handleLoadMoreOrders}
                      disabled={loadingMore}
                      style={{ padding: '10px 24px', fontSize: '0.9rem', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontWeight: '600', cursor: 'pointer' }}
                    >
                      {loadingMore ? 'Carregando...' : '⬇️ Carregar mais 100'}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setLoadingMore(true); setLoadAll(true); }}
                      disabled={loadingMore}
                      style={{ padding: '10px 24px', fontSize: '0.9rem', borderRadius: '8px', border: '1px solid #7c3aed', background: '#7c3aed', color: '#ffffff', fontWeight: '600', cursor: 'pointer' }}
                    >
                      {loadingMore ? 'Carregando...' : '📋 Carregar até 1.000'}
                    </button>
                  </div>
                )}

              </div>
            </div>
          ) : (
            // Conferência de pagamento. Esta aba já teve mutirões de reenvio (música presa e
            // WhatsApp de "música pronta"), removidos em 20/09/2026 por serem de incidentes
            // encerrados ou falso positivo — sobrou o que é útil no dia a dia.
            <div style={{ maxWidth: '900px', margin: '0 auto' }}>
              <h2 style={{ fontSize: '1.5rem', fontWeight: '800', color: '#0f172a', marginBottom: '8px' }}>Conferência de Pagamentos</h2>
              <p style={{ color: '#64748b', fontSize: '0.9rem', marginBottom: '24px' }}>
                Pergunta à Efí quais cobranças foram realmente pagas e não liberaram o produto.
              </p>

              {/* Duas etapas de propósito: o admin primeiro VÊ a lista do que a Efí diz que foi
                  pago e não liberou, e só então decide confirmar. Cobre também add-on avulso, que
                  nunca mexe em paymentStatus e some de qualquer conferência que só olhe esse campo. */}
              <div className="glass-card" style={{ padding: '20px', borderRadius: '14px', backgroundColor: '#ffffff', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
                <h3 style={{ fontSize: '1rem', fontWeight: '800', color: '#0f172a', marginBottom: '6px' }}>
                  Conferir pagamentos contra a Efí
                </h3>
                <p style={{ color: '#64748b', fontSize: '0.85rem', marginBottom: '14px' }}>
                  Pergunta à Efí, cobrança por cobrança, quais foram realmente pagas e não liberaram
                  o produto — música ou add-on. A conferência não altera nada; depois de ver a lista
                  você decide se confirma.
                </p>

                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '14px' }}>
                  <label style={{ fontSize: '0.85rem', color: '#334155', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    Período:
                    <select
                      value={auditDias}
                      onChange={(e) => setAuditDias(Number(e.target.value))}
                      style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.85rem' }}
                    >
                      <option value={1}>24 horas</option>
                      <option value={3}>3 dias</option>
                      <option value={7}>7 dias</option>
                      <option value={15}>15 dias</option>
                      <option value={30}>30 dias</option>
                    </select>
                  </label>

                  <label style={{ fontSize: '0.85rem', color: '#334155', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={auditSoCopiaram} onChange={(e) => setAuditSoCopiaram(e.target.checked)} />
                    📋 Só quem copiou o PIX
                  </label>

                  <button
                    type="button"
                    onClick={() => handleAuditPayments(false, 0)}
                    disabled={auditing}
                    className="btn btn-primary"
                    style={{ padding: '11px 20px', fontSize: '0.9rem', fontWeight: '700', opacity: auditing ? 0.6 : 1, cursor: auditing ? 'wait' : 'pointer' }}
                  >
                    {auditing ? '⏳ Conferindo...' : '🔎 Conferir pagamentos'}
                  </button>
                </div>

                {auditResult && (
                  auditResult.error ? (
                    <div style={{ padding: '12px 16px', backgroundColor: '#fee2e2', border: '1px solid #ef4444', borderRadius: '8px', color: '#991b1b', fontWeight: '600', fontSize: '0.85rem' }}>
                      {auditResult.error}
                    </div>
                  ) : (
                    <div style={{ padding: '12px 16px', backgroundColor: auditResult.pagosNaoLiberados > 0 ? '#fef3c7' : '#d1fae5', border: `1px solid ${auditResult.pagosNaoLiberados > 0 ? '#f59e0b' : '#10b981'}`, borderRadius: '8px', color: auditResult.pagosNaoLiberados > 0 ? '#92400e' : '#065f46', fontSize: '0.85rem' }}>
                      <strong>
                        {auditResult.verificados} cobrança(s) conferida(s) em {auditResult.dias} dia(s) —{' '}
                        {auditResult.pagosNaoLiberados} paga(s) e não liberada(s)
                        {auditResult.pagosNaoLiberados > 0 ? ` (${formatBrl(auditResult.valorTotal)})` : ''}.
                      </strong>
                      {auditResult.naoVerificados > 0 && (
                        <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px dashed #cbd5e1' }}>
                          <p style={{ fontWeight: '600', marginBottom: '8px' }}>
                            ⚠️ {auditResult.naoVerificados} cobrança(s) ainda não foram conferidas neste período.
                          </p>
                          {auditResult.proximoOffset !== null && (
                            <button
                              type="button"
                              onClick={() => handleAuditPayments(false, auditResult.proximoOffset)}
                              disabled={auditing}
                              style={{
                                padding: '8px 16px',
                                backgroundColor: '#2563eb',
                                color: '#ffffff',
                                border: 'none',
                                borderRadius: '8px',
                                fontWeight: '700',
                                fontSize: '0.85rem',
                                cursor: auditing ? 'wait' : 'pointer'
                              }}
                            >
                              {auditing ? '⏳ Conferindo próximo lote...' : `⏭️ Conferir próximo lote (${Math.min(60, auditResult.naoVerificados)} de ${auditResult.naoVerificados} restantes)`}
                            </button>
                          )}
                        </div>
                      )}

                      {auditResult.itens?.length > 0 && (
                        <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {auditResult.itens.map((it) => (
                            <div key={it.txid} style={{ padding: '8px 10px', background: '#ffffff', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '0.8rem', color: '#0f172a' }}>
                              <strong>{it.orderNumber || it.orderId}</strong> · {it.customerName || 'Cliente'} · {it.customerPhone || 'sem telefone'}
                              <br />
                              {it.tipo === 'addon' ? `Add-on (${it.sku})` : 'Música'} · {formatBrl(Number(it.valor || 0))} · pago em {it.pagoEm ? new Date(it.pagoEm).toLocaleString('pt-BR') : '—'}
                              {it.aprovado && <span style={{ color: '#059669', fontWeight: '700' }}> · ✅ liberado agora</span>}
                              {it.erroAprovacao && <span style={{ color: '#b91c1c', fontWeight: '700' }}> · ❌ falhou ao liberar</span>}
                            </div>
                          ))}

                          {!auditResult.aplicado && (
                            <button
                              type="button"
                              onClick={() => handleAuditPayments(true)}
                              disabled={auditing}
                              style={{ marginTop: '6px', padding: '11px 20px', fontSize: '0.88rem', fontWeight: '800', borderRadius: '8px', border: 'none', background: '#059669', color: '#fff', cursor: auditing ? 'wait' : 'pointer' }}
                            >
                              ✅ Confirmar e liberar {auditResult.pagosNaoLiberados} pagamento(s)
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                )}
              </div>


              {/* Removidos em 20/09/2026 a pedido do dono: o mutirão de reenvio do WhatsApp
                  "música pronta" (incidente de 14/08, já encerrado) e a lista de "pedidos travados
                  na geração", que na prática só juntava quem desistiu antes de aprovar a letra —
                  falso positivo, sem motivo registrado. Conferência de pagamento vive no card 2. */}
            </div>
          )}

        </div>
      </main>
    </div>
  );
}

const styles = {
  wrapper: {
    minHeight: '100vh',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: '#f8fafc',
    color: '#0f172a',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
  loadingWrapper: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f8fafc',
  },
  spinner: {
    width: '40px',
    height: '40px',
    border: '3px solid #e2e8f0',
    borderTopColor: '#7c3aed',
    borderRadius: '50%',
    animation: 'spin 1s linear infinite',
  },
  header: {
    backgroundColor: '#ffffff',
    borderBottom: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
  },
  headerContainer: {
    maxWidth: '1280px',
    margin: '0 auto',
    padding: '16px 20px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: '12px',
  },
  tabBtn: {
    padding: '8px 16px',
    borderRadius: '8px',
    border: 'none',
    fontSize: '0.9rem',
    fontWeight: '600',
    cursor: 'pointer',
    transition: 'all 0.2s',
  },
  userInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: '16px',
  },
  logoutBtn: {
    background: 'none',
    border: 'none',
    color: '#dc2626',
    fontSize: '0.9rem',
    fontWeight: '700',
    cursor: 'pointer',
    outline: 'none',
  },
  metricsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '20px',
  },
  metricCard: {
    padding: '24px',
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '14px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  metricLabel: {
    fontSize: '0.85rem',
    color: '#64748b',
    fontWeight: '700',
  },
  metricValue: {
    fontSize: '1.8rem',
    fontWeight: '800',
  },
  filterBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '16px',
    borderBottom: '1px solid #e2e8f0',
    paddingBottom: '16px',
    marginBottom: '20px',
  },
  filterTitle: {
    flex: 1,
  },
  filterBtns: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap',
  },
  filterBtn: {
    background: 'none',
    border: 'none',
    padding: '8px 12px',
    cursor: 'pointer',
    fontSize: '0.9rem',
    outline: 'none',
    transition: 'all 0.2s',
  },
  loadingOrders: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '60px 0',
  },
  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '60px 20px',
    textAlign: 'center',
    backgroundColor: '#ffffff',
    borderRadius: '16px',
    border: '1px solid #e2e8f0',
  },
  tableCard: {
    overflowX: 'auto',
    backgroundColor: '#ffffff',
    borderRadius: '16px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 4px 12px rgba(0,0,0,0.03)',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    textAlign: 'left',
  },
  thRow: {
    backgroundColor: '#f8fafc',
    borderBottom: '2px solid #e2e8f0',
  },
  th: {
    padding: '10px 12px',
    fontSize: '0.68rem',
    whiteSpace: 'nowrap',
    fontWeight: '800',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
  },
  tr: {
    borderBottom: '1px solid #f1f5f9',
    transition: 'background-color 0.15s',
  },
  td: {
    padding: '9px 12px',
    fontSize: '0.86rem',
    verticalAlign: 'middle',
    color: '#1e293b',
  },
  statusBadge: {
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: '100px',
    fontSize: '0.68rem',
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: '0.03em',
  },
  formLabel: {
    fontSize: '0.8rem',
    fontWeight: '700',
    color: '#475569',
    marginBottom: '4px',
    display: 'block',
  },
  adminInput: {
    width: '100%',
    padding: '10px 14px',
    backgroundColor: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    color: '#0f172a',
    fontSize: '0.9rem',
    outline: 'none',
  },
  whiteCard: {
    backgroundColor: '#ffffff',
    padding: '24px',
    borderRadius: '14px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
  },
  manageBtn: {
    padding: '6px 12px',
    fontSize: '0.8rem',
    backgroundColor: '#f1f5f9',
    color: '#475569',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontWeight: 'bold',
    textDecoration: 'none',
    display: 'inline-block'
  },
  deleteSingleBtn: {
    padding: '4px 7px',
    fontSize: '0.75rem',
    backgroundColor: '#fef2f2',
    color: '#dc2626',
    border: '1px solid #fca5a5',
    borderRadius: '6px',
    fontWeight: 'bold',
    cursor: 'pointer'
  },
  addBtn: {
    padding: '6px 14px',
    fontSize: '0.85rem',
    backgroundColor: '#f1f5f9',
    color: '#0f172a',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontWeight: 'bold',
    cursor: 'pointer'
  }
};
