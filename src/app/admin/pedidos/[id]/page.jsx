'use client';

export const runtime = 'edge';

import React, { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { montarAlteracoes } from '@/lib/alteracoesDoPedido';
import { onAuthStateChanged, auth, getAdminAuthToken } from '@/lib/authClient';
import { explicarFalhaGeracao } from '@/lib/motivoFalhaGeracao';
import { formatToWhatsAppNumber } from '@/lib/whatsappTemplates';
import { AUDIO_CACHE_VERSION } from '@/lib/audioCacheVersion';
import { hasPreviewTrackingData } from '@/lib/previewTracking';
import { buildSunoPayload } from '@/lib/sunoPayload';
import { vozDasTags, trocarVozNasTags } from '@/lib/vozTags';
import BotaoColar from '@/components/admin/BotaoColar';
import OrigemVersao from '@/components/admin/OrigemVersao';
import PainelPlayback from '@/components/admin/PainelPlayback';
import AdminAudioPlayer from '@/components/admin/AdminAudioPlayer';
import PlatformIcon from '@/components/admin/PlatformIcon';
import EditarTelefoneCliente from '@/components/admin/EditarTelefoneCliente';
import LiberarPacoteFamilia from '@/components/admin/LiberarPacoteFamilia';
import { getOrderPlatform, PLATFORMS } from '@/lib/trafficSource';
import { isStripePayment, calculateStripeFee, calculateStripeNet, getPayoutStatus } from '@/lib/paymentFees';
import { isUSOrder } from '@/lib/country';
import Link from 'next/link';
import dynamic from 'next/dynamic';

// Ferramentas de uso raro: o código só baixa quando a seção é aberta.
const BonusOrderManager = dynamic(() => import('@/components/admin/BonusOrderManager'));
const EnviarMusicasAoCliente = dynamic(() => import('@/components/admin/EnviarMusicasAoCliente'));
const MusicaManual = dynamic(() => import('@/components/admin/MusicaManual'));
const PuxarMusica = dynamic(() => import('@/components/admin/PuxarMusica'));

export default function OrderDetailsAdmin() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [erroCarga, setErroCarga] = useState('');
  // Campos que o admin mexeu. Só eles vão no "Salvar": mandar o formulário inteiro devolvia o pedido
  // para a música de quando a página foi aberta se uma versão nova chegasse no meio (21/12/2026).
  const [editados, setEditados] = useState(() => new Set());
  const marcar = (campo) => setEditados((antes) => (antes.has(campo) ? antes : new Set(antes).add(campo)));
  // Editable fields
  const [customerName, setCustomerName] = useState('');
  const [honoreeName, setHonoreeName] = useState('');
  const [productionStatus, setProductionStatus] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [audioUrl2, setAudioUrl2] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('PENDENTE');
  const [hasVideoAccess, setHasVideoAccess] = useState(false);
  // Liberação manual dos outros add-ons (cortesia/suporte) — mesmo padrão do vídeo, pedido
  // 04/09/2026: só dava pra liberar vídeo pelo painel, faltava playback/carta/retrospectiva.
  const [hasPlaybackAccess, setHasPlaybackAccess] = useState(false);
  const [hasCartaAccess, setHasCartaAccess] = useState(false);
  const [hasRetrospectivaAccess, setHasRetrospectivaAccess] = useState(false);
  const [hasKaraokeAccess, setHasKaraokeAccess] = useState(false);
  const [hasCustomVoiceAccess, setHasCustomVoiceAccess] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [notifyCooldown, setNotifyCooldown] = useState(0);
  const [notifyMsg, setNotifyMsg] = useState('');
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [checkPaymentMsg, setCheckPaymentMsg] = useState('');
  const [copiedClientLink, setCopiedClientLink] = useState(false);
  const [copiedImpactLink, setCopiedImpactLink] = useState(false);
  const [copiedLyrics, setCopiedLyrics] = useState(false);
  const [copiedTags, setCopiedTags] = useState(false);

  const [sunoPrompt, setSunoPrompt] = useState('');
  const [useCustomVoice, setUseCustomVoice] = useState(false);
  const [checkingKieVoice, setCheckingKieVoice] = useState(false);
  const [kieVoiceDiagnostic, setKieVoiceDiagnostic] = useState(null);
  // Voz clonada da cliente que existe fora deste pedido (pedido principal ou cadastro por telefone).
  // Caso real 18/11/2026: cliente clonou a voz no pedido pago e o pedido bônus veio sem a voz, sem
  // jeito de regerar com o timbre dela pelo painel.
  const [vozDisponivel, setVozDisponivel] = useState(null);
  const [vinculandoVoz, setVinculandoVoz] = useState(false);

  // Suno AI direct generation states
  const [generatingSuno, setGeneratingSuno] = useState(false);
  const [pollingStatus, setPollingStatus] = useState('');
  const [generatedTracks, setGeneratedTracks] = useState([]);
  const [sunoError, setSunoError] = useState('');

  // Estado para vinculação a conta de usuário
  const [orderUserId, setOrderUserId] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [selectedAccountUserId, setSelectedAccountUserId] = useState('');
  const [linkingAccountBusy, setLinkingAccountBusy] = useState(false);
  const [accountLinkingMsg, setAccountLinkingMsg] = useState('');
  const [showAccountSelector, setShowAccountSelector] = useState(false);
  const [accountSearchQuery, setAccountSearchQuery] = useState('');

  // Histórico de versões de áudio geradas
  const [audioHistory, setAudioHistory] = useState([]);
  const [restoringVersionId, setRestoringVersionId] = useState(null);
  const [expandedLyricsVersionId, setExpandedLyricsVersionId] = useState(null);

  const router = useRouter();
  const params = useParams();
  const orderId = params.id;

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

  useEffect(() => {
    if (notifyCooldown <= 0) return;
    const timer = setInterval(() => {
      setNotifyCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [notifyCooldown]);

  const fetchOrder = async () => {
    try {
      let data = null;
      let token = null;
      try {
        token = await getAdminAuthToken();
      } catch (e) {}
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.order) data = json.order;
      }

      if (data) {
        setErroCarga('');
        setEditados(new Set());
        setOrder(data);
        setOrderUserId(data.userId || data.user_id || null);
        setCustomerName(data.customerName || data.customer_name || '');
        setHonoreeName(data.honoreeName || data.honoree_name || '');
        // Regeração em andamento aparece como AUDIO_GERADO na leitura; o formulário precisa do status
        // real para "Salvar" não marcar como pronta uma versão que ainda não chegou.
        setProductionStatus(data.gerandoNovaVersao ? 'GERANDO_AUDIO' : (data.productionStatus || 'LETRA_APROVADA'));
        setPaymentStatus(data.paymentStatus || 'PENDENTE');
        setHasVideoAccess(Boolean(data.hasVideoAccess || data.videoAddonPaid));
        setHasPlaybackAccess(Boolean(data.hasPlaybackAccess || data.playbackAddonPaid));
        setHasCartaAccess(Boolean(data.hasCartaAccess || data.cartaAddonPaid));
        setHasRetrospectivaAccess(Boolean(data.hasRetrospectivaAccess || data.retrospectivaAddonPaid));
        setHasKaraokeAccess(Boolean(data.hasKaraokeAccess || data.karaokeAddonPaid));
        setHasCustomVoiceAccess(Boolean(data.hasCustomVoiceAccess || data.customVoiceAddonPaid || data.extras?.hasCustomVoiceAccess || data.extras?.customVoiceAddonPaid));
        
        const isProxy = (u) => typeof u === 'string' && u.includes('/api/audio/proxy');
        let initialAudio1 = data.audioFiles?.[0] || data.audioUrl || '';
        let initialAudio2 = data.audioFiles?.[1] || '';
        if (isProxy(initialAudio1) || isProxy(initialAudio2)) {
          const hist = data.audioHistory || data.extras?.audioHistory || [];
          for (let i = hist.length - 1; i >= 0; i--) {
            const hFiles = hist[i]?.audioFiles;
            if (Array.isArray(hFiles)) {
              if (isProxy(initialAudio1) && hFiles[0] && !isProxy(hFiles[0])) initialAudio1 = hFiles[0];
              if (isProxy(initialAudio2) && hFiles[1] && !isProxy(hFiles[1])) initialAudio2 = hFiles[1];
              break;
            }
          }
        }
        setAudioUrl(initialAudio1);
        setAudioUrl2(initialAudio2);
        setVideoUrl(data.videoFile || data.videoUrl || '');
        setLyrics(data.lyrics || data.sunoTracks?.[0]?.prompt || '');
        // Achado 04/09/2026: `value={sunoPrompt || getSunoStylePrompt()}` no input fazia o campo
        // "voltar pro que estava" sempre que ficava vazio no meio de uma edição (selecionar tudo e
        // apagar, por exemplo) — sem valor, o `||` recalculava o texto padrão na hora e reaparecia
        // ali, mesmo o campo ainda estando focado. Corrigido inicializando já com o valor final
        // (nunca string vazia) e o input passou a usar só o estado, sem fallback em tempo real.
        // Achado 12/09/2026 (dono do estúdio: "o prompt de estilo tá muito simples"): este fallback
        // era uma fórmula própria, bem mais pobre que buildSunoPayload (usada por /criar) — sempre
        // cravava "acoustic guitar" mesmo pra Funk/Trap/Eletrônica, e lia `data.emotion`, campo que
        // não existe no pedido (o real é `musicMood`), então "emotional" saía fixo sempre. Unificado
        // com a MESMA função usada na geração normal do cliente, pra nunca divergir (ver topo de
        // src/lib/sunoPayload.js).
        setSunoPrompt(data.sunoPrompt || buildSunoPayload(data).tags);
        const hasClonedVoice = Boolean(data.isCustomVoice || data.customVoiceId || data.extras?.isCustomVoice || data.extras?.customVoiceId);
        setUseCustomVoice(hasClonedVoice);
        if (Array.isArray(data.audioHistory)) {
          setAudioHistory(data.audioHistory);
        }
      } else if (res.status !== 404) {
        // Antes mostrava um pedido inventado ("Cliente", pago) e deixava salvar por cima do real.
        setErroCarga('Não consegui abrir o pedido agora. O servidor pode estar lento.');
      }
    } catch (err) {
      console.error("Erro ao buscar pedido:", err);
      setErroCarga('Não consegui abrir o pedido agora. Confira a internet e tente de novo.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user || !orderId) return;
    fetchOrder();
  }, [user, orderId]);

  const fetchAccounts = async () => {
    try {
      setLoadingAccounts(true);
      const idToken = await getAdminAuthToken();
      const res = await fetch('/api/admin/accounts', {
        headers: { ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) }
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        setAccounts(json.users || []);
      }
    } catch (err) {
      console.warn('Falha ao buscar contas no admin:', err);
    } finally {
      setLoadingAccounts(false);
    }
  };

  const handleLinkOrderToUser = async (targetUserId) => {
    const finalUserId = targetUserId || selectedAccountUserId;
    if (!finalUserId || !orderId) return;
    setLinkingAccountBusy(true);
    setAccountLinkingMsg('');
    try {
      const idToken = await getAdminAuthToken();
      const res = await fetch('/api/admin/accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
        },
        body: JSON.stringify({
          action: 'link_order',
          userId: finalUserId,
          orderId: order?.id || orderId
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Erro ao vincular pedido à conta');
      setOrderUserId(finalUserId);
      setOrder(prev => ({ ...prev, userId: finalUserId }));
      setAccountLinkingMsg(`✅ ${data.message || 'Pedido vinculado com sucesso!'}`);
      setShowAccountSelector(false);
      setSelectedAccountUserId('');
      fetchAccounts();
    } catch (err) {
      setAccountLinkingMsg(`❌ ${err.message}`);
    } finally {
      setLinkingAccountBusy(false);
    }
  };

  const handleUnlinkOrderFromUser = async () => {
    if (!orderId) return;
    if (!window.confirm('Deseja realmente desvincular este pedido da conta de usuário?')) return;
    setLinkingAccountBusy(true);
    setAccountLinkingMsg('');
    try {
      const idToken = await getAdminAuthToken();
      const res = await fetch('/api/admin/accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
        },
        body: JSON.stringify({
          action: 'unlink_order',
          orderId: order?.id || orderId
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Erro ao desvincular pedido');
      setOrderUserId(null);
      setOrder(prev => ({ ...prev, userId: null }));
      setAccountLinkingMsg(`✅ ${data.message || 'Pedido desvinculado com sucesso!'}`);
      fetchAccounts();
    } catch (err) {
      setAccountLinkingMsg(`❌ ${err.message}`);
    } finally {
      setLinkingAccountBusy(false);
    }
  };

  const handleSaveOrder = async (extra = {}) => {
    setUpdating(true);
    setSuccessMsg('');
    const mudancas = {
      ...montarAlteracoes(editados, {
        customerName, honoreeName, productionStatus, paymentStatus, lyrics, sunoPrompt, videoUrl, audioUrl, audioUrl2,
        hasVideoAccess, hasPlaybackAccess, hasCartaAccess, hasRetrospectivaAccess, hasKaraokeAccess, hasCustomVoiceAccess,
      }),
      ...extra,
    };
    try {
      const token = await getAdminAuthToken();
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ orderId, ...mudancas })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setOrder(prev => ({ ...prev, ...mudancas }));
      if (extra.paymentStatus) setPaymentStatus(extra.paymentStatus);
      setEditados(new Set());
      setSuccessMsg('✓ Salvo');
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err) {
      console.error(err);
      setSuccessMsg('❌ Não salvou. Tente de novo.');
      setTimeout(() => setSuccessMsg(''), 6000);
    } finally {
      setUpdating(false);
    }
  };

  const handleLiberarPedido = () => {
    if (!window.confirm('Liberar este pedido como pago? O cliente passa a ouvir e baixar as músicas completas.')) return;
    handleSaveOrder({ paymentStatus: 'PAGAMENTO_APROVADO' });
  };

  // Reenvia a notificação de "pagamento aprovado" — necessário quando o status é aprovado manualmente
  // aqui no painel, porque esse updateDoc é feito direto do browser e não passa por
  // applyPaymentApproval (único lugar que dispara o WhatsApp automático).
  const handleNotifyPayment = async () => {
    if (notifying || notifyCooldown > 0) return;
    setNotifying(true);
    setNotifyMsg('');
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/notify-payment-approved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ orderId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setNotifyMsg('✅ Cliente notificado no WhatsApp!');
        setNotifyCooldown(15);
      } else {
        setNotifyMsg(`❌ ${data.error || 'Falha ao notificar.'}`);
      }
    } catch (err) {
      setNotifyMsg('❌ Falha ao notificar cliente.');
    } finally {
      setNotifying(false);
      setTimeout(() => setNotifyMsg(''), 5000);
    }
  };

  // Reconsulta a Efí AGORA pra este pedido, em vez de esperar o webhook ou a reconciliação por cron
  // (a cada 10min) — achado 30/08/2026: pedido pago de verdade só foi aprovado pelo sistema minutos
  // DEPOIS de o admin ter editado paymentStatus manualmente aqui na tela, achando que precisava
  // forçar. Editar o campo direto pula a verificação real (payments.md) e não grava paymentId/paidAt
  // (só o form de baixo faz isso — quem grava esses dois é sempre applyPaymentApproval). Este botão
  // dá o mesmo resultado — na hora — sem abrir mão de checar de verdade: chama a mesma rota pública
  // que o polling do cliente usa, que só aprova depois de confirmar na Efí.
  const handleCheckPaymentNow = async () => {
    let txid = order?.paymentIntentId || order?.extras?.paymentIntentId || order?.paymentId || order?.extras?.paymentId || order?.txid;
    const prevIds = order?.previousPaymentIntentIds || order?.extras?.previousPaymentIntentIds;
    if (!txid && Array.isArray(prevIds) && prevIds.length > 0) {
      txid = prevIds[prevIds.length - 1];
    }
    if (!txid) {
      txid = window.prompt('Este pedido ainda não tem identificador Pix (txid) registrado automaticamente. Se você tem o txid da cobrança na Efí, digite ou cole aqui:');
      if (!txid || !txid.trim()) {
        setCheckPaymentMsg('⚠️ Verificação cancelada: nenhum txid informado.');
        setTimeout(() => setCheckPaymentMsg(''), 4000);
        return;
      }
      txid = txid.trim();
    }

    setCheckingPayment(true);
    setCheckPaymentMsg('');
    try {
      const res = await fetch(`/api/payments/status?orderId=${orderId}&paymentId=${encodeURIComponent(txid)}`);
      const data = await res.json().catch(() => ({}));

      if (data.status === 'approved') {
        // A rota já rodou applyPaymentApproval (paymentStatus/paymentId/paidAt gravados de verdade)
        // — só falta refletir aqui na tela sem precisar recarregar a página inteira.
        const freshRes = await fetch(`/api/orders/${encodeURIComponent(orderId)}`);
        if (freshRes.ok) {
          const freshJson = await freshRes.json();
          const freshData = freshJson?.order;
          if (freshData) {
            setOrder(freshData);
            setPaymentStatus(freshData.paymentStatus || 'PENDENTE');
            setHasVideoAccess(Boolean(freshData.hasVideoAccess || freshData.videoAddonPaid));
            setHasPlaybackAccess(Boolean(freshData.hasPlaybackAccess || freshData.playbackAddonPaid));
            setHasCartaAccess(Boolean(freshData.hasCartaAccess || freshData.cartaAddonPaid));
            setHasRetrospectivaAccess(Boolean(freshData.hasRetrospectivaAccess || freshData.retrospectivaAddonPaid));
            setHasKaraokeAccess(Boolean(freshData.hasKaraokeAccess || freshData.karaokeAddonPaid));
            setHasCustomVoiceAccess(Boolean(freshData.hasCustomVoiceAccess || freshData.customVoiceAddonPaid || freshData.extras?.hasCustomVoiceAccess || freshData.extras?.customVoiceAddonPaid));
            if (Array.isArray(freshData.audioHistory)) {
              setAudioHistory(freshData.audioHistory);
            }
          }
        }
        setCheckPaymentMsg('✅ Pagamento confirmado na Efí e aprovado agora!');
      } else if (data.status === 'pending') {
        setCheckPaymentMsg('⏳ A Efí ainda não confirma este pagamento. Se o cliente já pagou, pode levar alguns instantes.');
      } else {
        setCheckPaymentMsg(`❌ ${data.error || 'Não foi possível verificar agora.'}`);
      }
    } catch (err) {
      setCheckPaymentMsg('❌ Falha ao consultar a Efí.');
    } finally {
      setCheckingPayment(false);
      setTimeout(() => setCheckPaymentMsg(''), 8000);
    }
  };

  const handleCopyClientLink = () => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}/entrega?orderId=${orderId}`;
    navigator.clipboard.writeText(url);
    setCopiedClientLink(true);
    setTimeout(() => setCopiedClientLink(false), 3000);
  };

  // Link de "pague conforme o impacto emocional" (ver /pagar) — pra mandar manualmente por
  // WhatsApp depois de terminar a música do cliente. Separado do link de entrega normal.
  const handleCopyImpactLink = () => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}/pagar?orderId=${orderId}`;
    navigator.clipboard.writeText(url);
    setCopiedImpactLink(true);
    setTimeout(() => setCopiedImpactLink(false), 3000);
  };

  const handleCopyLyrics = () => {
    if (typeof window === 'undefined') return;
    const textToCopy = lyrics || order?.lyrics || order?.sunoTracks?.[0]?.prompt || '';
    if (!textToCopy) return;
    navigator.clipboard.writeText(textToCopy);
    setCopiedLyrics(true);
    setTimeout(() => setCopiedLyrics(false), 3000);
  };

  const handleCopyTags = () => {
    if (typeof window === 'undefined') return;
    let tagsToCopy = sunoPrompt;
    if (!tagsToCopy && order) {
      try {
        tagsToCopy = buildSunoPayload(order).tags;
      } catch (e) {
        tagsToCopy = `${order.musicStyle || 'Pop'}, ${order.musicMood || 'Emocionante'}`;
      }
    }
    if (!tagsToCopy) return;
    navigator.clipboard.writeText(tagsToCopy);
    setCopiedTags(true);
    setTimeout(() => setCopiedTags(false), 3000);
  };

  const handleDownload = async (url, filename) => {
    if (!url) return;
    // Sempre pelo proxy (nunca direto na CDN da Kie.ai): é ele que sabe tentar as fontes
    // alternativas quando uma delas falha ou devolve corpo vazio — ver
    // src/app/api/audio/proxy/route.js (incidente 28/08/2026, download do admin quebrado com
    // "MissingKey" enquanto a mesma faixa seguia disponível na outra CDN).
    const isAlreadyProxied = url.startsWith('/api/') || url.startsWith('blob:');
    const base = isAlreadyProxied ? url : `/api/audio/proxy?url=${encodeURIComponent(url)}&v=${AUDIO_CACHE_VERSION}`;
    // ?download= faz o servidor mandar Content-Disposition — sem isso o navegador toca o arquivo em
    // vez de baixar quando o link é aberto direto (ver src/app/api/audio/proxy/route.js).
    const downloadUrl = base.startsWith('/api/')
      ? `${base}${base.includes('?') ? '&' : '?'}download=${encodeURIComponent(filename)}`
      : base;

    try {
      // 1. Tenta baixar via fetch + Blob: cria URL local blob: que o navegador obrigatoriamente
      // salva como arquivo para download no disco, sem jamais abrir o tocador de áudio
      const res = await fetch(downloadUrl);
      if (res.ok) {
        const blob = await res.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.setAttribute('download', filename);
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.parentNode.removeChild(link);
        setTimeout(() => window.URL.revokeObjectURL(blobUrl), 15000);
        return;
      }
    } catch (e) {
      console.warn('[admin/pedidos] Fallback para download direto via link:', e);
    }

    try {
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.setAttribute('download', filename);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.parentNode.removeChild(link);
    } catch (err) {
      console.warn('Erro ao iniciar o download:', err);
      // Abre em nova aba para nunca navegar para fora da página do painel admin
      window.open(downloadUrl, '_blank');
    }
  };

  const handleResetVideo = async () => {
    if (!window.confirm("Tem certeza que deseja resetar completamente o vídeo deste pedido? Isso apagará o status, o link atual e todas as fotos enviadas pela cliente.")) return;
    setUpdating(true);
    setSuccessMsg('');
    try {
      const token = await getAdminAuthToken();
      await fetch('/api/orders/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          orderId,
          videoUrl: '',
          videoFile: '',
          slideshowImages: [],
          videoStatus: '',
          videoProgress: 0
        })
      });
      setVideoUrl('');
      setOrder(prev => ({
        ...prev,
        videoUrl: '',
        videoFile: '',
        slideshowImages: [],
        videoStatus: ''
      }));
      setSuccessMsg('✅ Vídeo resetado com sucesso! A cliente já pode gerar novamente.');
      setTimeout(() => setSuccessMsg(''), 5000);
    } catch (err) {
      console.error(err);
      setSuccessMsg('❌ Erro ao resetar vídeo no banco.');
      setTimeout(() => setSuccessMsg(''), 4000);
    } finally {
      setUpdating(false);
    }
  };

  const handleRestoreVersion = async (version) => {
    if (!version || !Array.isArray(version.audioFiles) || version.audioFiles.length === 0) {
      alert('Esta versão não possui faixas de áudio válidas para restaurar.');
      return;
    }

    const versionLabel = `Versão ${version.version || ''}`;
    const confirmMsg = `Deseja restaurar a ${versionLabel} como o áudio ATIVO do pedido?\n\n` +
      `Isso atualizará os links de áudio na tela de entrega do cliente imediatamente para as faixas desta versão.`;

    if (!window.confirm(confirmMsg)) {
      return;
    }

    setRestoringVersionId(version.id);
    try {
      const newAudioUrl = version.audioFiles[0] || version.audioUrl || '';
      const newAudioUrl2 = version.audioFiles[1] || '';
      const newAudioFiles = [newAudioUrl, newAudioUrl2].filter(Boolean);

      const updatedHistory = (audioHistory || []).map((v) => ({
        ...v,
        active: v.id === version.id || v.version === version.version
      }));

      const token = await getAdminAuthToken();
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          orderId,
          audioUrl: newAudioUrl,
          audioFiles: newAudioFiles,
          audioHistory: updatedHistory,
          updatedAt: new Date().toISOString()
        })
      });

      if (!res.ok) {
        throw new Error('Falha ao comunicar com o servidor ao restaurar versão.');
      }

      setAudioUrl(newAudioUrl);
      setAudioUrl2(newAudioUrl2);
      setAudioHistory(updatedHistory);
      setOrder(prev => ({
        ...prev,
        audioUrl: newAudioUrl,
        audioFiles: newAudioFiles,
        audioHistory: updatedHistory
      }));

      setSuccessMsg(`✅ ${versionLabel} restaurada com sucesso! O cliente já está ouvindo esta versão.`);
      setTimeout(() => setSuccessMsg(''), 5000);
    } catch (err) {
      console.error('Erro ao restaurar versão:', err);
      alert(`❌ Erro ao restaurar versão: ${err.message}`);
    } finally {
      setRestoringVersionId(null);
    }
  };

  const handleSetTrackAsPrimary = async (url, label = 'Faixa') => {
    if (!url) return;
    if (!window.confirm(`Deseja definir "${label}" como o Áudio Principal (Versão 1) do pedido?`)) return;

    try {
      const newAudioFiles = [url, audioUrl2].filter(Boolean);
      const token = await getAdminAuthToken();
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          orderId,
          audioUrl: url,
          audioFiles: newAudioFiles,
          updatedAt: new Date().toISOString()
        })
      });
      if (!res.ok) throw new Error('Falha ao atualizar.');

      setAudioUrl(url);
      setOrder(prev => ({ ...prev, audioUrl: url, audioFiles: newAudioFiles }));
      setSuccessMsg(`✅ "${label}" definida como Áudio Principal!`);
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (e) {
      alert(`❌ Erro ao definir áudio principal: ${e.message}`);
    }
  };

  const handleSetTrackAsSecondary = async (url, label = 'Faixa') => {
    if (!url) return;
    if (!window.confirm(`Deseja definir "${label}" como Áudio Secundário (Bônus) do pedido?`)) return;

    try {
      const newAudioFiles = [audioUrl, url].filter(Boolean);
      const token = await getAdminAuthToken();
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          orderId,
          audioFiles: newAudioFiles,
          updatedAt: new Date().toISOString()
        })
      });
      if (!res.ok) throw new Error('Falha ao atualizar.');

      setAudioUrl2(url);
      setOrder(prev => ({ ...prev, audioFiles: newAudioFiles }));
      setSuccessMsg(`✅ "${label}" definida como Áudio Secundário!`);
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (e) {
      alert(`❌ Erro ao definir áudio secundário: ${e.message}`);
    }
  };

  const getSunoStylePrompt = () => buildSunoPayload(order || {}).tags;
  const vozAtualTags = vozDasTags(sunoPrompt);

  // Troca completa da voz nas tags (src/lib/vozTags.js). A versão antiga tirava só "female lead
  // vocal" e deixava "woman singing" — e a música continuava saindo feminina (07/12/2026).
  const setVoiceTag = (type) => {
    setSunoPrompt(trocarVozNasTags(sunoPrompt || getSunoStylePrompt(), type));
    marcar('sunoPrompt');
  };

  const pedidoTemVoz = Boolean(order?.customVoiceId || order?.isCustomVoice || order?.extras?.customVoiceId || order?.extras?.isCustomVoice);

  useEffect(() => {
    let ativo = true;
    setVozDisponivel(null);
    if (!order || pedidoTemVoz) return () => { ativo = false; };
    const rel = order.relatedOrder;
    const relVoz = rel?.customVoiceId || rel?.extras?.customVoiceId;
    if (relVoz) {
      setVozDisponivel({
        voiceId: relVoz,
        recordId: rel?.customVoiceRecordId || rel?.extras?.customVoiceRecordId || rel?.extras?.voiceRecordingId || null,
        accountId: rel?.customVoiceAccountId || rel?.extras?.customVoiceAccountId || rel?.extras?.accountId || null,
        origem: `pedido #${rel.orderNumber || rel.id}`,
      });
      return () => { ativo = false; };
    }
    const fone = order.customerPhone || order.customer_phone;
    if (!fone) return () => { ativo = false; };
    fetch(`/api/voice/check?phone=${encodeURIComponent(fone)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (ativo && j?.found && j.voice?.voiceId) {
          setVozDisponivel({ voiceId: j.voice.voiceId, recordId: j.voice.voiceRecordingId || null, accountId: null, origem: 'cadastro de voz da cliente' });
        }
      })
      .catch((e) => console.warn('[admin/pedido] Falha ao procurar voz clonada da cliente:', e?.message));
    return () => { ativo = false; };
  }, [order?.id, pedidoTemVoz]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAttachCustomVoice = async () => {
    if (!vozDisponivel?.voiceId) return;
    setVinculandoVoz(true);
    try {
      const token = await getAdminAuthToken();
      const extrasVoz = {
        isCustomVoice: true,
        customVoiceId: vozDisponivel.voiceId,
        ...(vozDisponivel.recordId ? { customVoiceRecordId: vozDisponivel.recordId } : {}),
        ...(vozDisponivel.accountId ? { customVoiceAccountId: vozDisponivel.accountId } : {}),
      };
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          orderId,
          isCustomVoice: true,
          customVoiceId: vozDisponivel.voiceId,
          voiceType: 'minha_voz',
          extras: { ...(order?.extras || {}), ...extrasVoz },
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `HTTP ${res.status}`);
      }
      await fetchOrder();
      setUseCustomVoice(true);
    } catch (e) {
      alert('Não foi possível vincular a voz: ' + (e.message || 'erro desconhecido'));
    } finally {
      setVinculandoVoz(false);
    }
  };

  const handleDetachCustomVoice = async () => {
    if (!confirm('Deseja desvincular a voz clonada deste pedido? As próximas gerações usarão as vozes normais de estúdio do Suno.')) return;
    try {
      const token = await getAdminAuthToken();
      const fallbackVoice = (order?.voiceType && order.voiceType !== 'minha_voz' && order.voiceType !== 'solo')
        ? order.voiceType
        : 'feminina';

      // 1. Atualiza o pedido principal
      await fetch('/api/orders/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          orderId,
          isCustomVoice: false,
          customVoiceId: null,
          voiceType: fallbackVoice,
          extras: {
            ...(order?.extras || {}),
            isCustomVoice: false,
            customVoiceId: null,
          }
        })
      });

      // 2. Se houver 2ª geração vinculada, desvincula dela também!
      const childOrderId = order?.secondGeneration?.id || order?.secondGenerationOrderId || order?.segundaGeracaoOrderId;
      if (childOrderId) {
        try {
          await fetch('/api/orders/update', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: JSON.stringify({
              orderId: childOrderId,
              isCustomVoice: false,
              customVoiceId: null,
              voiceType: fallbackVoice,
              extras: {
                ...(order?.secondGeneration?.extras || {}),
                isCustomVoice: false,
                customVoiceId: null,
              }
            })
          });
        } catch (childErr) {
          console.warn('Falha ao desvincular voz do pedido bônus:', childErr);
        }
      }

      setUseCustomVoice(false);
      setOrder(prev => ({
        ...prev,
        isCustomVoice: false,
        customVoiceId: null,
        voiceType: fallbackVoice,
        extras: { ...(prev?.extras || {}), isCustomVoice: false, customVoiceId: null }
      }));
      await fetchOrder();
      alert('Voz clonada desvinculada com sucesso de todas as versões do pedido (Principal e 2ª Geração)!');
    } catch (e) {
      alert('Erro ao desvincular voz: ' + e.message);
    }
  };

  // A verificação gratuita da KIE consulta a disponibilidade real da Voice Persona.
  // Não inicia geração, não gasta créditos de música e não altera o pedido.
  const handleDiagnoseKieVoice = async () => {
    if (!orderId) return;
    setCheckingKieVoice(true);
    setKieVoiceDiagnostic(null);
    try {
      const token = await getAdminAuthToken();
      if (!token) throw new Error('Sua sessão expirou. Entre novamente no painel.');
      const res = await fetch('/api/admin/voice/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ orderId, useCustomVoice }),
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Não foi possível consultar a KIE.');
      setKieVoiceDiagnostic(data);
    } catch (err) {
      setKieVoiceDiagnostic({ error: err.message || 'Falha de rede ao consultar a KIE.' });
    } finally {
      setCheckingKieVoice(false);
    }
  };

  // Voz expirada na Kie: cria um link de renovação (o cliente só lê uma frase nova) e abre o
  // WhatsApp com a mensagem pronta para o cliente.
  const [renovandoVoz, setRenovandoVoz] = useState(false);
  const [linkRenovacao, setLinkRenovacao] = useState('');
  const handleRenovarVoz = async () => {
    if (!orderId) return;
    setRenovandoVoz(true);
    try {
      const token = await getAdminAuthToken();
      if (!token) throw new Error('Sua sessão expirou. Entre novamente no painel.');
      const res = await fetch('/api/admin/voice/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'renovar', orderId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.invite?.token) throw new Error(data.error || 'Não foi possível criar o link de renovação.');
      const link = `${window.location.origin}/voz/gravar/${data.invite.token}`;
      setLinkRenovacao(link);
      const nome = String(data.invite.customerName || '').split(' ')[0] || '';
      const msg = `Oi${nome ? ` ${nome}` : ''}! Para terminar sua música com a sua voz, preciso que você leia uma frase curtinha no link abaixo (leva menos de 1 minuto). Assim que você gravar, a música fica pronta:\n\n${link}`;
      const tel = String(data.invite.phone || '').replace(/\D/g, '');
      if (tel) window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    } catch (err) {
      alert(err.message || 'Falha ao criar o link de renovação.');
    } finally {
      setRenovandoVoz(false);
    }
  };

  // Troca o Voice ID do pedido pelo ID que a investigação achou disponível na Kie. O servidor
  // refaz a investigação e só aceita um ID que a Kie devolveu para esta voz e confirmou agora.
  const handleCorrigirVozKie = async (novoId) => {
    if (!orderId || !novoId) return;
    if (!window.confirm(`Trocar o Voice ID deste pedido para ...${novoId.slice(-8)}? O cadastro de timbres desse cliente também é atualizado.`)) return;
    setCheckingKieVoice(true);
    try {
      const token = await getAdminAuthToken();
      if (!token) throw new Error('Sua sessão expirou. Entre novamente no painel.');
      const res = await fetch('/api/admin/voice/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ orderId, useCustomVoice, corrigirPara: novoId }),
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.corrigido) throw new Error(data.error || 'Não foi possível corrigir a voz.');
      setOrder((prev) => (prev ? { ...prev, customVoiceId: novoId, extras: { ...(prev.extras || {}), customVoiceId: novoId } } : prev));
      setKieVoiceDiagnostic({ ok: true, voiceAvailable: true, willUseClonedVoice: true, voiceIdSuffix: data.voiceIdSuffix, message: `Voz corrigida. Pode gerar a música.${data.timbresAtualizados ? ' O cadastro de timbres do cliente também foi atualizado.' : ''}` });
    } catch (err) {
      setKieVoiceDiagnostic({ error: err.message || 'Falha ao corrigir a voz.' });
    } finally {
      setCheckingKieVoice(false);
    }
  };

  const handleGenerateSuno = async () => {
    if (!lyrics.trim()) {
      alert('Por favor, informe a letra da música antes de gerar no Suno AI.');
      return;
    }
    const vozTags = vozDasTags(sunoPrompt || getSunoStylePrompt());
    if (vozTags.conflito && !window.confirm('As tags estão pedindo voz MASCULINA e FEMININA ao mesmo tempo, e a Suno pode escolher qualquer uma.\n\nClique em Cancelar e use o botão Masculina ou Feminina para corrigir. Gerar mesmo assim?')) {
      return;
    }
    setGeneratingSuno(true);
    setSunoError('');
    setPollingStatus('Enviando solicitação ao Suno API...');
    setGeneratedTracks([]);

    const tagsFinal = sunoPrompt || getSunoStylePrompt();
    try {
      const token = await getAdminAuthToken();
      const salvou = await fetch('/api/orders/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          orderId,
          sunoPrompt: tagsFinal,
          // A letra editada só era salva pelo botão Salvar: gerava com a nova e o pedido ficava com a velha.
          ...(editados.has('lyrics') ? { lyrics } : {}),
          productionStatus: 'GERANDO_AUDIO'
        })
      });
      setProductionStatus('GERANDO_AUDIO');
      if (salvou.ok) setEditados((antes) => new Set([...antes].filter((c) => c !== 'lyrics' && c !== 'sunoPrompt')));
    } catch (err) {
      console.warn('Falha ao salvar o prompt de estilo antes de gerar:', err.message);
    }

    // A geração não começou: o pedido volta para a versão ativa (antes ficava "Nova versão sendo
    // gerada" para sempre, porque o status GERANDO_AUDIO já tinha sido gravado acima).
    const voltarStatusSemGeracao = async () => {
      const temAudio = Boolean(order?.audioUrl || (Array.isArray(order?.audioFiles) && order.audioFiles.length));
      if (!temAudio) return;
      try {
        const token = await getAdminAuthToken();
        await fetch('/api/orders/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ orderId, productionStatus: 'AUDIO_GERADO' }),
        });
        setProductionStatus('AUDIO_GERADO');
      } catch (e) {
        console.warn('Falha ao voltar o status do pedido:', e?.message);
      }
    };

    try {
      // O token marca a versão como pedida pelo painel (histórico: você x bot).
      const tokenAdmin = await getAdminAuthToken().catch(() => null);
      const response = await fetch('/api/suno/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(tokenAdmin ? { Authorization: `Bearer ${tokenAdmin}` } : {}) },
        body: JSON.stringify({
          prompt: lyrics,
          tags: tagsFinal,
          orderId,
          useCustomVoice
        })
      });

      const rawResponse = await response.text();
      let data;
      try {
        data = JSON.parse(rawResponse);
      } catch (parseError) {
        const status = response.status ? `HTTP ${response.status}` : 'sem status HTTP';
        if (!response.ok) await voltarStatusSemGeracao();
        throw new Error(
          response.ok
            ? 'O servidor retornou uma resposta inválida ao iniciar a geração.'
            : `O servidor não conseguiu iniciar a geração (${status}). Tente novamente em instantes.`
        );
      }

      if (!response.ok) {
        await voltarStatusSemGeracao();
        throw new Error(data.error || 'Falha ao iniciar geração.');
      }
      
      if (!data.taskId) {
        throw new Error("Nenhum taskId retornado pela API.");
      }
      
      pollSunoStatus(data.taskId);
    } catch (err) {
      console.error(err);
      setSunoError(err.message || 'Ocorreu um erro.');
      setGeneratingSuno(false);
    }
  };

  const pollSunoStatus = (taskId) => {
    let attempts = 0;
    const maxAttempts = 72;
    
    setPollingStatus('Aguardando Suno compor e renderizar áudios (2 a 4 min)...');
    
    const interval = setInterval(async () => {
      attempts++;
      try {
        const res = await fetch(`/api/suno/status?taskId=${taskId}`);
        if (res.ok) {
          const statusData = await res.json();
          
          if (statusData.status === 'COMPLETED' && statusData.tracks && statusData.tracks.length > 0) {
            setGeneratedTracks(statusData.tracks);
            setPollingStatus('✅ Geração concluída com sucesso!');
            clearInterval(interval);
            setGeneratingSuno(false);
            
            const validTracks = statusData.tracks.filter(t => t.audio_url);
            if (validTracks[0]) {
              setAudioUrl(validTracks[0].audio_url);
            }
            if (validTracks[1]) {
              setAudioUrl2(validTracks[1].audio_url);
            }

            // Recarrega os dados consolidados do pedido para que o estado do React
            // reflita a substituição automática das faixas e a URL definitiva do R2
            try {
              const freshRes = await fetch(`/api/orders/${encodeURIComponent(orderId)}`);
              if (freshRes.ok) {
                const freshJson = await freshRes.json();
                const freshData = freshJson?.order;
                if (freshData) {
                  setOrder(freshData);
                  if (freshData.audioFiles?.[0] || freshData.audioUrl) {
                    setAudioUrl(freshData.audioFiles?.[0] || freshData.audioUrl);
                  }
                  if (freshData.audioFiles?.[1]) {
                    setAudioUrl2(freshData.audioFiles[1]);
                  }
                  if (freshData.productionStatus) {
                    setProductionStatus(freshData.productionStatus);
                  }
                  if (Array.isArray(freshData.audioHistory)) {
                    setAudioHistory(freshData.audioHistory);
                  }
                }
              }
            } catch (freshErr) {
              console.warn('[admin] Falha ao recarregar dados do pedido após nova geração:', freshErr?.message);
            }
          }
        }
      } catch (err) {
        console.error(err);
      }

      if (attempts >= maxAttempts) {
        clearInterval(interval);
        setPollingStatus('');
        setSunoError('Tempo limite esgotado. Verifique a página ou tente de novo.');
        setGeneratingSuno(false);
      }
    }, 5000);
  };

  if (checkingAuth || loading) {
    return (
      <div style={styles.loadingWrapper}>
        <div style={styles.spinner} />
      </div>
    );
  }

  if (!order) {
    return (
      <div style={styles.wrapper}>
        <div className="container" style={{ padding: '60px 20px', textAlign: 'center' }}>
          <h2 style={{ color: '#0f172a' }}>{erroCarga || 'Pedido não encontrado'}</h2>
          {erroCarga && <button type="button" onClick={() => { setLoading(true); fetchOrder(); }} style={{ ...styles.acao, margin: '16px 16px 0 0' }}>Tentar de novo</button>}
          <Link href="/admin" style={{ color: '#7c3aed', fontWeight: 'bold', marginTop: '16px', display: 'inline-block' }}>
            ← Voltar ao painel admin
          </Link>
        </div>
      </div>
    );
  }

  const ehBonus = Boolean(order.isSecondGeneration || order.parentOrderId || order.origem === 'segunda_geracao' || order.paidSku === 'segunda_geracao_bonus');
  const pago = order.paymentStatus === 'PAGAMENTO_APROVADO' || order.paymentStatus === 'PAGO';
  const paiId = order.parentOrderId || order.relatedOrder?.id;
  const bonus = ehBonus ? null : order.secondGeneration;
  const temAlteracao = editados.size > 0;
  const pacotes = [
    ['hasVideoAccess', '🎬 Vídeo', hasVideoAccess, setHasVideoAccess],
    ['hasKaraokeAccess', '🎤 Karaokê', hasKaraokeAccess, setHasKaraokeAccess],
    ['hasPlaybackAccess', '🎧 Playback', hasPlaybackAccess, setHasPlaybackAccess],
    ['hasCartaAccess', '💌 Carta', hasCartaAccess, setHasCartaAccess],
    ['hasRetrospectivaAccess', '📖 Retrospectiva', hasRetrospectivaAccess, setHasRetrospectivaAccess],
    ['hasCustomVoiceAccess', '🎙️ Minha voz', hasCustomVoiceAccess, setHasCustomVoiceAccess],
  ];
  const detalhes = [
    ['Ocasião', order.occasion], ['Relação', order.relationship], ['Ritmo', order.musicStyle], ['Clima', order.musicMood],
    ['Qualidades', order.qualities], ['Frase obrigatória', order.requiredPhrase], ['Assuntos proibidos', order.forbiddenSubjects],
    ['História', order.story], ['Momentos marcantes', order.importantMoments],
  ].filter(([, v]) => v);

  return (
    <div className="admin-order-page-wrapper" style={{ ...styles.wrapper, paddingBottom: '88px' }}>
      <header style={styles.header}>
        <div style={styles.headerContainer}>
          <Link href="/admin" style={styles.backLink}>← Painel</Link>
          <span style={{ fontSize: '0.82rem', color: '#64748b', fontWeight: '700' }}>{order.orderNumber || orderId}</span>
        </div>
      </header>

      <main style={{ flex: 1, padding: '16px 0', width: '100%', boxSizing: 'border-box' }}>
        <div className="container" style={{ maxWidth: '1280px', margin: '0 auto', padding: '0 20px', width: '100%', boxSizing: 'border-box' }}>

          {/* Quem é, situação e a página do cliente */}
          <section className="admin-card-responsive" style={styles.card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: '800', color: '#0f172a' }}>{order.honoreeName || 'Sem nome'}</h1>
              <span role="status" style={{ ...styles.selo, background: pago ? '#dcfce7' : '#fef3c7', color: pago ? '#166534' : '#92400e' }}>{pago ? '✓ Pago' : 'Não pago'}</span>
              {ehBonus && <span style={{ ...styles.selo, background: '#dbeafe', color: '#1e40af' }}>Música bônus</span>}
              {isUSOrder(order) && <span style={{ ...styles.selo, background: '#eff6ff', color: '#1d4ed8' }}>🇺🇸 EUA</span>}
            </div>
            <p style={{ margin: '6px 0 0', color: '#475569', fontSize: '0.92rem' }}>
              {order.customerName || 'Cliente'} • <EditarTelefoneCliente orderId={orderId} telefone={order.customerPhone} onSalvo={(novo) => setOrder(prev => ({ ...prev, customerPhone: novo }))} />
            </p>
            <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: order.previewListenedAt ? '#15803d' : '#64748b' }}>
              {order.previewListenedAt ? `🎧 Ouviu a prévia em ${new Date(order.previewListenedAt).toLocaleString('pt-BR')}` : hasPreviewTrackingData(order) ? 'Ainda não ouviu a prévia' : ''}
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px', marginTop: '14px' }}>
              <a href={`/entrega?orderId=${orderId}`} target="_blank" rel="noopener noreferrer" style={{ ...styles.acao, ...styles.acaoForte }}>Abrir página do cliente</a>
              <button type="button" onClick={handleCopyClientLink} style={styles.acao}>{copiedClientLink ? '✓ Link copiado' : 'Copiar link da página'}</button>
              {order.customerPhone && (
                <a href={`https://wa.me/${formatToWhatsAppNumber(order.customerPhone)}`} target="_blank" rel="noopener noreferrer" style={styles.acao}>Abrir WhatsApp</a>
              )}
              {ehBonus && paiId && <Link href={`/admin/pedidos/${paiId}`} style={styles.acao}>Abrir pedido principal</Link>}
              {bonus?.id && <Link href={`/admin/pedidos/${bonus.id}`} style={styles.acao}>Abrir música bônus</Link>}
            </div>
            <EnviarMusicasAoCliente order={order} compacto />
          </section>

          <div className="admin-order-grid-enxuto">
            <div>
              <section className="admin-card-responsive" style={styles.card}>
                <h2 style={styles.cardTitle}>Liberar pedido e pacotes</h2>
                {!pago && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', marginBottom: '14px' }}>
                    <button type="button" onClick={handleLiberarPedido} disabled={updating} style={{ ...styles.acao, background: '#166534', borderColor: '#166534', color: '#fff' }}>Liberar pedido</button>
                    <button type="button" onClick={handleCheckPaymentNow} disabled={checkingPayment} style={styles.acao}>{checkingPayment ? 'Consultando…' : 'Conferir pagamento na Efí'}</button>
                  </div>
                )}
                {checkPaymentMsg && <p role="status" style={styles.aviso}>{checkPaymentMsg}</p>}
                <div role="group" aria-label="Pacotes liberados" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))', gap: '8px' }}>
                  {pacotes.map(([campo, rotulo, ligado, mudar]) => (
                    <button key={campo} type="button" aria-pressed={ligado} onClick={() => { mudar(!ligado); marcar(campo); }}
                      style={{ ...styles.acao, justifyContent: 'space-between', background: ligado ? '#dcfce7' : '#fff', borderColor: ligado ? '#86efac' : '#cbd5e1', color: ligado ? '#166534' : '#334155' }}>
                      <span>{rotulo}</span><span aria-hidden="true">{ligado ? '✓' : '+'}</span>
                    </button>
                  ))}
                </div>
                <p style={{ margin: '10px 0 0', fontSize: '0.8rem', color: '#64748b' }}>Toque para liberar ou tirar e depois em Salvar.</p>
                {!ehBonus && <LiberarPacoteFamilia order={order} orderId={order.id || orderId} onLiberado={fetchOrder} />}
                {pago && (
                  <div style={{ marginTop: '14px' }}>
                    <button type="button" onClick={handleNotifyPayment} disabled={notifying || notifyCooldown > 0} style={{ ...styles.acao, width: '100%' }}>
                      {notifying ? 'Enviando…' : notifyCooldown > 0 ? `Aguarde ${notifyCooldown}s` : 'Avisar o cliente que está liberado'}
                    </button>
                    {notifyMsg && <p role="status" style={styles.aviso}>{notifyMsg}</p>}
                  </div>
                )}
              </section>

              {(order.hasPlaybackAccess || order.playbackAddonPaid) && <PainelPlayback orderId={order.id || orderId} order={order} />}

              <section id="card-suno" className="admin-card-responsive" style={styles.card}>
                <h2 style={styles.cardTitle}>Letra e tags</h2>
                <div style={styles.formGroup}>
                  <div style={styles.linhaRotulo}>
                    <label htmlFor="pedido-letra" style={{ ...styles.label, margin: 0 }}>Letra</label>
                    <span style={styles.botoesRotulo}>
                      <button type="button" onClick={handleCopyLyrics} style={styles.copiar}>{copiedLyrics ? '✓ Copiada' : 'Copiar'}</button>
                      <BotaoColar campoId="pedido-letra" rotulo="Letra" valor={lyrics} onMudar={(v) => { setLyrics(v); marcar('lyrics'); }} style={styles.copiar} />
                    </span>
                  </div>
                  <textarea id="pedido-letra" value={lyrics} onChange={(e) => { setLyrics(e.target.value); marcar('lyrics'); }} rows={12} style={styles.textarea} />
                </div>
                <div style={styles.formGroup}>
                  <div style={styles.linhaRotulo}>
                    <label htmlFor="pedido-tags" style={{ ...styles.label, margin: 0 }}>Tags</label>
                    <span style={styles.botoesRotulo}>
                      <button type="button" onClick={handleCopyTags} style={styles.copiar}>{copiedTags ? '✓ Copiadas' : 'Copiar'}</button>
                      <BotaoColar campoId="pedido-tags" rotulo="Tags" valor={sunoPrompt} onMudar={(v) => { setSunoPrompt(v); marcar('sunoPrompt'); }} style={styles.copiar} />
                    </span>
                  </div>
                  <textarea id="pedido-tags" value={sunoPrompt} onChange={(e) => { setSunoPrompt(e.target.value); marcar('sunoPrompt'); }} rows={4} style={{ ...styles.textarea, lineHeight: 1.45, fontFamily: 'inherit' }} />
                </div>
                {/* Seletores rápidos de tipo de voz para o prompt */}
                <div style={{ marginBottom: '16px' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: '700', color: '#475569', display: 'block', marginBottom: '6px' }}>
                    🎤 Tipo de Voz no Prompt (Tags):
                  </span>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => setVoiceTag('masculina')}
                      style={{
                        fontSize: '0.75rem',
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: (vozAtualTags.masculina && !vozAtualTags.feminina && !vozAtualTags.dueto) ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                        background: (vozAtualTags.masculina && !vozAtualTags.feminina && !vozAtualTags.dueto) ? '#eff6ff' : '#ffffff',
                        color: (vozAtualTags.masculina && !vozAtualTags.feminina && !vozAtualTags.dueto) ? '#1d4ed8' : '#334155',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                      title="Força voz masculina no Suno (male lead vocal)"
                    >
                      👨 Masculina
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoiceTag('feminina')}
                      style={{
                        fontSize: '0.75rem',
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: (vozAtualTags.feminina && !vozAtualTags.masculina && !vozAtualTags.dueto) ? '1.5px solid #db2777' : '1px solid #cbd5e1',
                        background: (vozAtualTags.feminina && !vozAtualTags.masculina && !vozAtualTags.dueto) ? '#fdf2f8' : '#ffffff',
                        color: (vozAtualTags.feminina && !vozAtualTags.masculina && !vozAtualTags.dueto) ? '#be185d' : '#334155',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                      title="Força voz feminina no Suno (female lead vocal)"
                    >
                      👩 Feminina
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoiceTag('dueto')}
                      style={{
                        fontSize: '0.75rem',
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: vozAtualTags.dueto ? '1.5px solid #7c3aed' : '1px solid #cbd5e1',
                        background: vozAtualTags.dueto ? '#f5f3ff' : '#ffffff',
                        color: vozAtualTags.dueto ? '#6d28d9' : '#334155',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                      title="Força dueto masculino e feminino no Suno"
                    >
                      👫 Dueto
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoiceTag('nenhuma')}
                      style={{
                        fontSize: '0.75rem',
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        background: '#f8fafc',
                        color: '#64748b',
                        fontWeight: '600',
                        cursor: 'pointer'
                      }}
                      title="Remove a especificação de gênero da voz e deixa a IA decidir"
                    >
                      🚫 Sem preferência
                    </button>
                  </div>
                  {vozAtualTags.conflito && (
                    <p role="alert" style={{ margin: '8px 0 0', padding: '8px 10px', borderRadius: '8px', background: '#fef2f2', border: '1.5px solid #fca5a5', color: '#b91c1c', fontSize: '0.8rem', fontWeight: '700' }}>
                      ⚠️ As tags pedem voz masculina E feminina ao mesmo tempo. Clique em Masculina ou Feminina para deixar só uma.
                    </p>
                  )}
                </div>

                {/* Cliente tem voz clonada em outro pedido/cadastro, mas este pedido não: oferecer vincular */}
                {!pedidoTemVoz && vozDisponivel && (
                  <div style={{ marginBottom: '16px', padding: '12px 14px', borderRadius: '10px', background: '#fefce8', border: '1.5px solid #fde68a' }}>
                    <p style={{ margin: '0 0 8px', fontSize: '0.84rem', fontWeight: '700', color: '#854d0e' }}>
                      🎙️ Esta cliente tem voz clonada ({vozDisponivel.origem}), mas este pedido está sem ela.
                    </p>
                    <button
                      type="button"
                      onClick={handleAttachCustomVoice}
                      disabled={vinculandoVoz}
                      style={{ fontSize: '0.82rem', padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#7c3aed', color: '#fff', fontWeight: '700', cursor: vinculandoVoz ? 'wait' : 'pointer' }}
                    >
                      {vinculandoVoz ? 'Vinculando…' : 'Usar a voz dela neste pedido'}
                    </button>
                  </div>
                )}

                {/* Se o pedido possui Voz Clonada (Minha Voz) */}
                {Boolean(order?.customVoiceId || order?.isCustomVoice || order?.extras?.customVoiceId || order?.extras?.isCustomVoice) && (
                  <div style={{ marginBottom: '16px', padding: '12px 14px', borderRadius: '10px', background: useCustomVoice ? '#f5f3ff' : '#f8fafc', border: `1.5px solid ${useCustomVoice ? '#c4b5fd' : '#cbd5e1'}` }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', fontWeight: '700', color: useCustomVoice ? '#6d28d9' : '#475569', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={useCustomVoice}
                          onChange={(e) => { setUseCustomVoice(e.target.checked); setKieVoiceDiagnostic(null); }}
                          style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                        />
                        🎙️ Usar Voz Clonada da Cliente nesta geração
                      </label>
                      <span style={{ fontSize: '0.72rem', padding: '2px 8px', borderRadius: '4px', background: useCustomVoice ? '#ede9fe' : '#e2e8f0', color: useCustomVoice ? '#5b21b6' : '#64748b', fontWeight: '700' }}>
                        {useCustomVoice ? 'Clonagem Ativa' : 'Voz Padrão Ativa'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', gap: '8px', flexWrap: 'wrap' }}>
                      <p style={{ margin: 0, fontSize: '0.76rem', color: useCustomVoice ? '#7c3aed' : '#059669', fontWeight: '600' }}>
                        {useCustomVoice
                          ? `Usando timbre clonado (Persona ID: ${order?.customVoiceId || order?.extras?.customVoiceId || 'Vinculada'}). Desmarque para gerar com voz padrão.`
                          : '✓ A próxima geração usará vozes normais do Suno (sem o timbre da cliente).'}
                      </p>
                      <button
                        type="button"
                        onClick={handleDetachCustomVoice}
                        style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '0.74rem', fontWeight: '700', textDecoration: 'underline', cursor: 'pointer', padding: 0 }}
                      >
                        Desvincular voz permanentemente
                      </button>
                    </div>
                    <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #ddd6fe' }}>
                      <button
                        type="button"
                        onClick={handleDiagnoseKieVoice}
                        disabled={checkingKieVoice || generatingSuno}
                        style={{ padding: '10px 12px', border: '1px solid #8b5cf6', borderRadius: '8px', fontWeight: 800, background: '#fff', color: '#6d28d9', cursor: checkingKieVoice ? 'wait' : 'pointer', width: '100%' }}
                      >
                        {checkingKieVoice ? '🔎 Consultando a KIE...' : '🔎 Verificar voz diretamente na KIE (grátis)'}
                      </button>
                      {kieVoiceDiagnostic && (
                        <div role="status" style={{ marginTop: '10px', padding: '10px', borderRadius: '8px', fontSize: '0.78rem', lineHeight: 1.55, background: kieVoiceDiagnostic.error || !kieVoiceDiagnostic.voiceAvailable || !kieVoiceDiagnostic.willUseClonedVoice ? '#fff7ed' : '#ecfdf5', color: '#334155', border: '1px solid #cbd5e1' }}>
                          {kieVoiceDiagnostic.error ? (
                            <strong>⚠️ {kieVoiceDiagnostic.error}</strong>
                          ) : (<>
                            <strong>
                              {kieVoiceDiagnostic.voiceAvailable ? '✅ Voice ID disponível na KIE.' : '❌ Voice ID indisponível na KIE.'}
                            </strong>
                            <div>{kieVoiceDiagnostic.message}</div>
                            <div style={{ marginTop: '6px' }}>
                              {kieVoiceDiagnostic.willUseClonedVoice
                                ? '✅ O pedido está configurado para enviar a voz clonada.'
                                : `⚠️ ${kieVoiceDiagnostic.reason}`}
                            </div>
                            {kieVoiceDiagnostic.voiceIdSuffix && <div>Identificador final: ...{kieVoiceDiagnostic.voiceIdSuffix}</div>}
                            {kieVoiceDiagnostic.investigacao && (
                              <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed #cbd5e1' }}>
                                {kieVoiceDiagnostic.investigacao.expirada && (
                                  <div style={{ marginBottom: '8px', padding: '8px', borderRadius: '8px', background: '#fef3c7', border: '1px solid #f59e0b' }}>
                                    <strong>⏳ A voz deste cliente expirou na Kie.</strong>
                                    <div>Não adianta gerar: o cliente precisa renovar a voz lendo uma frase curta (a amostra que ele já gravou é aproveitada).</div>
                                    <button type="button" onClick={handleRenovarVoz} disabled={checkingKieVoice || renovandoVoz}
                                      style={{ display: 'block', marginTop: '6px', width: '100%', padding: '9px 12px', borderRadius: '8px', border: 'none', background: '#d97706', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                                      {renovandoVoz ? 'Criando link…' : '🔄 Renovar voz (mandar link ao cliente)'}
                                    </button>
                                    {linkRenovacao && (
                                      <div style={{ marginTop: '6px', wordBreak: 'break-all' }}>
                                        Link: <a href={linkRenovacao} target="_blank" rel="noopener noreferrer">{linkRenovacao}</a>
                                        <div>Quando o cliente ler a frase, a música com a voz dele é gerada sozinha.</div>
                                      </div>
                                    )}
                                  </div>
                                )}
                                {kieVoiceDiagnostic.investigacao.expirada ? null : kieVoiceDiagnostic.investigacao.idCorreto ? (<>
                                  <strong>🔧 A Kie devolveu outro ID para esta voz, e ele está disponível: ...{kieVoiceDiagnostic.investigacao.idCorreto.slice(-8)}</strong>
                                  <button type="button" onClick={() => handleCorrigirVozKie(kieVoiceDiagnostic.investigacao.idCorreto)} disabled={checkingKieVoice}
                                    style={{ display: 'block', marginTop: '6px', width: '100%', padding: '9px 12px', borderRadius: '8px', border: 'none', background: '#16a34a', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                                    Corrigir a voz deste pedido
                                  </button>
                                </>) : (
                                  <strong>{(kieVoiceDiagnostic.investigacao.candidatos || []).length ? 'Outros IDs que a Kie devolveu também estão indisponíveis.' : 'A Kie não devolveu nenhum outro ID para esta voz.'}</strong>
                                )}
                                {(kieVoiceDiagnostic.investigacao.candidatos || []).map((c) => (
                                  <div key={c.id}>ID ...{c.id.slice(-8)}: {c.disponivel === true ? '✅ disponível' : c.disponivel === false ? '❌ indisponível' : '⚠️ sem resposta'}</div>
                                ))}
                                <details style={{ marginTop: '6px' }}>
                                  <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Resposta completa da Kie (para o suporte)</summary>
                                  <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: '0.68rem', maxHeight: '320px', overflow: 'auto', background: '#f8fafc', padding: '8px', borderRadius: '6px' }}>
                                    {JSON.stringify(kieVoiceDiagnostic.investigacao.respostasDaKie || kieVoiceDiagnostic.investigacao, null, 2)}
                                  </pre>
                                </details>
                              </div>
                            )}
                            <small>Este teste não gera música, não verifica fidelidade auditiva e não confirma o uso da voz em gerações anteriores.</small>
                          </>)}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <button type="button" onClick={handleGenerateSuno} disabled={generatingSuno} style={{ ...styles.acao, width: '100%', padding: '13px 14px', background: '#7c3aed', borderColor: '#7c3aed', color: '#fff', opacity: generatingSuno ? 0.7 : 1 }}>
                  {generatingSuno ? 'Gerando música…' : 'Gerar música com esta letra e tags'}
                </button>

                {pollingStatus && (
                  <div style={{ marginTop: '16px', fontSize: '0.85rem', color: '#7c3aed', backgroundColor: '#f5f3ff', padding: '10px', borderRadius: '6px', border: '1px solid #ddd6fe', textAlign: 'center', fontWeight: 'bold', wordBreak: 'break-word', minWidth: 0, maxWidth: '100%' }}>
                    {pollingStatus}
                  </div>
                )}

                {!sunoError && order?.sunoError && !order?.gerandoNovaVersao && (
                  <div style={{ marginTop: '16px', fontSize: '0.85rem', color: '#b91c1c', backgroundColor: '#fef2f2', padding: '10px', borderRadius: '6px', border: '1px solid #fca5a5', wordBreak: 'break-word' }}>
                    <strong>Última falha de geração{order?.sunoErrorAt ? ` (${new Date(order.sunoErrorAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})` : ''}:</strong>{' '}
                    {explicarFalhaGeracao(order.sunoError)}
                    <div style={{ marginTop: '4px', fontSize: '0.75rem', color: '#7f1d1d', fontFamily: 'monospace' }}>{order.sunoError}</div>
                  </div>
                )}

                {sunoError && (
                  <div style={{ marginTop: '16px', fontSize: '0.85rem', color: '#dc2626', backgroundColor: '#fef2f2', padding: '10px', borderRadius: '6px', border: '1px solid #fca5a5', textAlign: 'center', fontWeight: 'bold', wordBreak: 'break-word', minWidth: 0, maxWidth: '100%' }}>
                    ⚠️ {sunoError}
                  </div>
                )}

                {generatedTracks.length > 0 && (
                  <div style={{ marginTop: '20px', borderTop: '1px solid #e2e8f0', paddingTop: '16px', minWidth: 0, maxWidth: '100%', boxSizing: 'border-box' }}>
                    <h4 style={{ fontSize: '0.9rem', marginBottom: '10px', color: '#0f172a', fontWeight: 'bold' }}>Versões Geradas:</h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0, maxWidth: '100%' }}>
                      {generatedTracks.map((track, idx) => (
                        <div key={track.id || idx} style={{ padding: '12px', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0, maxWidth: '100%', boxSizing: 'border-box' }}>
                          <span style={{ fontSize: '0.85rem', fontWeight: 'bold', color: '#0f172a' }}>Versão {idx + 1} ({track.status})</span>
                          {track.audio_url ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0, maxWidth: '100%' }}>
                              <AdminAudioPlayer url={track.audio_url} eager />
                              <button 
                                type="button" 
                                onClick={() => handleSetTrackAsPrimary(track.audio_url, `Versão Gerada ${idx + 1}`)}
                                style={{ fontSize: '0.8rem', padding: '8px 10px', width: '100%', maxWidth: '100%', backgroundColor: '#e0e7ff', color: '#3730a3', border: '1px solid #c7d2fe', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
                              >
                                Usar como Áudio Principal 🎯
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Processando áudio...</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>

            <div>
              <section className="admin-card-responsive" style={styles.card}>
                <h2 style={styles.cardTitle}>Versões da música ({audioHistory.length})</h2>
                <EnviarMusicasAoCliente order={order} />
                {order?.gerandoNovaVersao && (
                  <div role="status" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '12px 14px', marginBottom: '14px', borderRadius: '8px', background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', fontSize: '0.82rem', lineHeight: '1.45' }}>
                    <span aria-hidden="true" style={{ fontSize: '1.1rem' }}>⏳</span>
                    <span>
                      <strong>Nova versão sendo gerada</strong>
                      {order?.sunoRequestedAt ? ` (pedida às ${new Date(order.sunoRequestedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})` : ''}.
                      {' '}Ela entra nesta lista quando a música chegar. Até lá o cliente continua ouvindo a versão ativa.
                    </span>
                  </div>
                )}

                {audioHistory.length === 0 ? (
                  <p style={{ margin: 0, color: '#64748b', fontSize: '0.88rem' }}>Nenhuma música gerada ainda.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0, maxWidth: '100%' }}>
                    {audioHistory.map((ver, vIdx) => {
                      // Uma só: a que toca para o cliente (vale na hora, ao trocar a faixa aqui na tela).
                      const tocando = audioUrl && audioHistory.find((v) => v.audioUrl === audioUrl || (Array.isArray(v.audioFiles) && v.audioFiles.includes(audioUrl)));
                      const isCurrentActive = tocando ? ver === tocando : Boolean(ver.active);
                      const formattedDate = ver.createdAt
                        ? new Date(ver.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                        : 'Data n/d';
                      const tracksList = Array.isArray(ver.audioFiles) && ver.audioFiles.length > 0
                        ? ver.audioFiles
                        : (ver.audioUrl ? [ver.audioUrl] : []);

                      const isLyricsExpanded = expandedLyricsVersionId === ver.id;

                      return (
                        <div
                          key={ver.id || `ver-${vIdx}`}
                          className="admin-card-responsive"
                          style={{
                            padding: '16px',
                            backgroundColor: isCurrentActive ? '#f0fdf4' : '#ffffff',
                            borderRadius: '12px',
                            border: isCurrentActive ? '2px solid #86efac' : '1px solid #e2e8f0',
                            boxShadow: isCurrentActive ? '0 2px 8px rgba(34, 197, 94, 0.12)' : '0 1px 3px rgba(0,0,0,0.04)',
                            transition: 'all 0.2s ease',
                            minWidth: 0,
                            maxWidth: '100%',
                            boxSizing: 'border-box',
                            overflow: 'hidden'
                          }}
                        >
                          {/* Cabeçalho da versão */}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '0.95rem', fontWeight: '800', color: isCurrentActive ? '#15803d' : '#0f172a' }}>
                                  {ver.label || `Versão ${ver.version || audioHistory.length - vIdx}`}
                                </span>
                                {isCurrentActive ? (
                                  <span style={{ fontSize: '0.7rem', fontWeight: '800', padding: '2px 8px', borderRadius: '6px', background: '#22c55e', color: '#ffffff', letterSpacing: '0.5px' }}>
                                    ⭐ ATIVA NO PEDIDO
                                  </span>
                                ) : (
                                  <span style={{ fontSize: '0.7rem', fontWeight: '600', padding: '2px 8px', borderRadius: '6px', background: '#f1f5f9', color: '#64748b' }}>
                                    Anterior
                                  </span>
                                )}
                                {ver.provider && (
                                  <span style={{ fontSize: '0.68rem', padding: '1px 6px', borderRadius: '4px', background: '#f3e8ff', color: '#7e22ce', fontWeight: '600' }}>
                                    {ver.provider === 'suno_local' ? '🖥️ Suno PC' : ver.provider === 'kie' ? '🟣 Kie.ai' : ver.provider === 'salpx' ? '🟢 Salpx' : ver.provider}
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px' }}>
                                Gerado em: {formattedDate} {ver.taskId ? `· ID: ${String(ver.taskId).slice(0, 8)}...` : ''}
                              </div>
                            </div>

                            {/* Botão de Restaurar Versão Inteira */}
                            {!isCurrentActive && (
                              <button
                                type="button"
                                onClick={() => handleRestoreVersion(ver)}
                                disabled={restoringVersionId === ver.id}
                                style={{
                                  fontSize: '0.78rem',
                                  padding: '6px 12px',
                                  backgroundColor: restoringVersionId === ver.id ? '#94a3b8' : '#7c3aed',
                                  color: '#ffffff',
                                  border: 'none',
                                  borderRadius: '6px',
                                  fontWeight: '700',
                                  cursor: restoringVersionId === ver.id ? 'default' : 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  boxShadow: '0 1px 3px rgba(124, 58, 237, 0.2)'
                                }}
                                title="Restaura esta versão inteira como ativa para o cliente"
                              >
                                {restoringVersionId === ver.id ? '⏳ Restaurando...' : '🔄 Restaurar esta Versão'}
                              </button>
                            )}
                          </div>

                          <OrigemVersao orderId={order.id || orderId} origem={ver.origem} />

                          {/* Prompt de Estilo / Tags da versão */}
                          {(ver.tags || ver.sunoPrompt) && (
                            <div style={{ marginBottom: '10px', fontSize: '0.75rem', background: isCurrentActive ? '#ffffff' : '#f8fafc', padding: '6px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', minWidth: 0, maxWidth: '100%', boxSizing: 'border-box' }}>
                              <span style={{ color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>
                                🏷️ <strong>Tags:</strong> {ver.tags || ver.sunoPrompt}
                              </span>
                              <button
                                type="button"
                                onClick={() => navigator.clipboard?.writeText(ver.tags || ver.sunoPrompt)}
                                style={{ background: 'none', border: 'none', color: '#7c3aed', fontSize: '0.72rem', fontWeight: 'bold', cursor: 'pointer', padding: 0, flexShrink: 0 }}
                              >
                                Copiar
                              </button>
                            </div>
                          )}

                          {/* Letra da versão (se salva e diferente) */}
                          {ver.lyrics && (
                            <div style={{ marginBottom: '12px' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => setExpandedLyricsVersionId(isLyricsExpanded ? null : ver.id)}
                                  style={{ background: 'none', border: 'none', color: '#6366f1', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer', padding: 0 }}
                                >
                                  {isLyricsExpanded ? '▼ Ocultar letra desta versão' : '▶ Ver letra usada nesta versão'}
                                </button>
                                {isLyricsExpanded && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLyrics(ver.lyrics);
                                      marcar('lyrics');
                                      alert('Letra desta versão colocada no pedido. Toque em Salvar para confirmar.');
                                    }}
                                    style={{ background: 'none', border: 'none', color: '#059669', fontSize: '0.72rem', fontWeight: 'bold', cursor: 'pointer', padding: 0 }}
                                  >
                                    Usar esta letra no pedido
                                  </button>
                                )}
                              </div>
                              {isLyricsExpanded && (
                                <pre style={{ marginTop: '6px', padding: '10px', background: '#f8fafc', borderRadius: '6px', fontSize: '0.75rem', color: '#334155', maxHeight: '180px', overflowY: 'auto', whiteSpace: 'pre-wrap', border: '1px solid #e2e8f0', fontFamily: 'inherit' }}>
                                  {ver.lyrics}
                                </pre>
                              )}
                            </div>
                          )}

                          {/* Faixas de Áudio desta versão */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0, maxWidth: '100%' }}>
                            {tracksList.map((trackUrl, tIdx) => {
                              const isThisPrimary = trackUrl === audioUrl;
                              const isThisSecondary = trackUrl === audioUrl2;
                              const trackLabel = `Faixa ${tIdx + 1} ${tIdx === 0 ? '(Principal)' : '(Bônus)'}`;

                              return (
                                <div
                                  key={`${ver.id || vIdx}-t-${tIdx}`}
                                  style={{
                                    padding: '10px 12px',
                                    backgroundColor: isThisPrimary ? '#ecfdf5' : isThisSecondary ? '#eff6ff' : '#f8fafc',
                                    borderRadius: '8px',
                                    border: isThisPrimary ? '1px solid #a7f3d0' : isThisSecondary ? '1px solid #bfdbfe' : '1px solid #e2e8f0',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '8px',
                                    minWidth: 0,
                                    maxWidth: '100%',
                                    boxSizing: 'border-box'
                                  }}
                                >
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#0f172a' }}>
                                      🎵 {trackLabel}
                                      {isThisPrimary && (
                                        <span style={{ marginLeft: '6px', fontSize: '0.7rem', color: '#059669', fontWeight: '800' }}>
                                          [Áudio Principal Ativo]
                                        </span>
                                      )}
                                      {isThisSecondary && (
                                        <span style={{ marginLeft: '6px', fontSize: '0.7rem', color: '#2563eb', fontWeight: '800' }}>
                                          [Bônus Ativo]
                                        </span>
                                      )}
                                    </span>
                                  </div>

                                  {/* Tocador de Áudio */}
                                  <AdminAudioPlayer url={trackUrl} />

                                  {/* Botões rápidos de controle da faixa */}
                                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                    {!isThisPrimary && (
                                      <button
                                        type="button"
                                        onClick={() => handleSetTrackAsPrimary(trackUrl, `${ver.label || 'V' + ver.version} - ${trackLabel}`)}
                                        style={{
                                          fontSize: '0.72rem',
                                          padding: '4px 8px',
                                          backgroundColor: '#e0e7ff',
                                          color: '#3730a3',
                                          border: '1px solid #c7d2fe',
                                          borderRadius: '5px',
                                          fontWeight: '600',
                                          cursor: 'pointer'
                                        }}
                                        title="Define esta faixa isolada como o áudio principal do pedido"
                                      >
                                        ⭐ Usar como Principal
                                      </button>
                                    )}
                                    {!isThisSecondary && (
                                      <button
                                        type="button"
                                        onClick={() => handleSetTrackAsSecondary(trackUrl, `${ver.label || 'V' + ver.version} - ${trackLabel}`)}
                                        style={{
                                          fontSize: '0.72rem',
                                          padding: '4px 8px',
                                          backgroundColor: '#eff6ff',
                                          color: '#1d4ed8',
                                          border: '1px solid #bfdbfe',
                                          borderRadius: '5px',
                                          fontWeight: '600',
                                          cursor: 'pointer'
                                        }}
                                        title="Define esta faixa isolada como o áudio bônus do pedido"
                                      >
                                        ➕ Usar como Bônus
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleDownload(trackUrl, `${order.orderNumber || orderId}-v${ver.version || vIdx + 1}-faixa${tIdx + 1}.mp3`)}
                                      style={{
                                        fontSize: '0.72rem',
                                        padding: '4px 8px',
                                        backgroundColor: '#f1f5f9',
                                        color: '#334155',
                                        border: '1px solid #cbd5e1',
                                        borderRadius: '5px',
                                        fontWeight: '600',
                                        cursor: 'pointer'
                                      }}
                                      title="Baixar MP3 desta faixa"
                                    >
                                      ⬇️ Baixar MP3
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="admin-card-responsive" style={styles.card}>
                <h2 style={styles.cardTitle}>Dados</h2>
                <div className="admin-grid-2cols" style={{ marginBottom: 0 }}>
                  <div style={styles.formGroup}>
                    <label htmlFor="pedido-cliente" style={styles.label}>Nome do cliente</label>
                    <input id="pedido-cliente" type="text" value={customerName} onChange={(e) => { setCustomerName(e.target.value); marcar('customerName'); }} style={styles.input} />
                  </div>
                  <div style={styles.formGroup}>
                    <label htmlFor="pedido-homenageado" style={styles.label}>Homenageado</label>
                    <input id="pedido-homenageado" type="text" value={honoreeName} onChange={(e) => { setHonoreeName(e.target.value); marcar('honoreeName'); }} style={styles.input} />
                  </div>
                </div>
                {detalhes.length > 0 && (
                  <Recolhido titulo="História e detalhes do pedido">
                    <dl style={{ margin: 0 }}>
                      {detalhes.map(([rotulo, valor]) => (
                        <div key={rotulo} style={{ marginBottom: '12px' }}>
                          <dt style={{ fontSize: '0.78rem', fontWeight: 700, color: '#64748b' }}>{rotulo}</dt>
                          <dd style={{ margin: '2px 0 0', fontSize: '0.92rem', lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{valor}</dd>
                        </div>
                      ))}
                    </dl>
                  </Recolhido>
                )}
              </section>

              <section className="admin-card-responsive" style={styles.card}>
                <h2 style={{ ...styles.cardTitle, marginBottom: '4px' }}>Outras ferramentas</h2>
                {!ehBonus && (
                  <Recolhido titulo={bonus ? 'Editar ou gerar a música bônus' : 'Criar a música bônus'}>
                    <BonusOrderManager parentOrder={order} secondGen={order?.secondGeneration} onRefresh={fetchOrder} handleDownload={handleDownload} />
                  </Recolhido>
                )}
                <Recolhido titulo="Colocar MP3 ou puxar de outro pedido">
                  <MusicaManual orderId={order?.id || orderId} onEnviada={fetchOrder} />
                  <PuxarMusica orderId={order?.id || orderId} onPuxada={fetchOrder} />
                </Recolhido>
                <Recolhido titulo="Status e links dos arquivos">
                  <div style={styles.formGroup}>
                    <label htmlFor="pedido-pagamento" style={styles.label}>Pagamento</label>
                    <select id="pedido-pagamento" value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); marcar('paymentStatus'); }} style={styles.select}>
                      {!['PENDENTE', 'PAGAMENTO_APROVADO', 'PAGO', 'RECUSADO'].includes(paymentStatus) && <option value={paymentStatus}>Aguardando pagamento</option>}
                      <option value="PENDENTE">Pendente</option>
                      <option value="PAGAMENTO_APROVADO">Pago (liberado)</option>
                      <option value="PAGO">Pago</option>
                      <option value="RECUSADO">Recusado</option>
                    </select>
                    {(() => {
                      const isPaid = order.paymentStatus === 'PAGAMENTO_APROVADO' || order.paymentStatus === 'PAGO' || order.paidAt || order.videoAddonPaid;
                      const isCard = isStripePayment(order);
                      if (!isPaid || !isCard) return null;
                      const gross = Number(order.paidAmount) || Number(order.total) || 9.99;
                      const fee = isCard ? calculateStripeFee(gross) : 0;
                      const net = isCard ? calculateStripeNet(gross) : gross;
                      const payout = isCard ? getPayoutStatus(order.paidAt || order.videoPaidAt || order.createdAt) : null;
                      return (
                        <div style={{ marginTop: '12px', padding: '12px', borderRadius: '10px', backgroundColor: isCard ? '#faf5ff' : '#f0fdfa', border: `1px solid ${isCard ? '#e9d5ff' : '#ccfbf1'}` }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                            <span style={{ fontSize: '0.85rem', fontWeight: '800', color: isCard ? '#7c3aed' : '#0f766e', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              {isCard ? '💳 Cartão de Crédito (Stripe)' : '⚡ PIX (Efí Bank)'}
                            </span>
                            <span style={{ fontSize: '0.75rem', fontWeight: '700', padding: '2px 8px', borderRadius: '6px', backgroundColor: isCard ? (payout?.isReleased ? '#dcfce7' : '#fef3c7') : '#dcfce7', color: isCard ? (payout?.isReleased ? '#15803d' : '#b45309') : '#15803d' }}>
                              {isCard ? (payout?.isReleased ? '✅ Repasse Liberado' : `⏳ Bloqueado D+30 (~${payout?.daysRemaining} dias)`) : '✅ Repasse Imediato (D+0)'}
                            </span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', fontSize: '0.8rem' }}>
                            <div>
                              <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Bruto Pago</span>
                              <strong style={{ color: '#0f172a' }}>R$ {gross.toFixed(2).replace('.', ',')}</strong>
                            </div>
                            <div>
                              <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Taxa Stripe</span>
                              <strong style={{ color: isCard ? '#dc2626' : '#64748b' }}>{isCard ? `-R$ ${fee.toFixed(2).replace('.', ',')}` : 'R$ 0,00'}</strong>
                            </div>
                            <div>
                              <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem' }}>Líquido Real</span>
                              <strong style={{ color: '#059669', fontSize: '0.9rem' }}>R$ {net.toFixed(2).replace('.', ',')}</strong>
                            </div>
                          </div>
                          {isCard && payout?.releaseDate && !payout?.isReleased && (
                            <p style={{ margin: '8px 0 0', fontSize: '0.74rem', color: '#6d28d9' }}>
                              🗓️ Previsão de liberação no saldo Stripe: <strong>{payout.releaseDate.toLocaleDateString('pt-BR')}</strong> (30 dias após a compra).
                            </p>
                          )}
                        </div>
                      );
                    })()}
                    {pago && <button type="button" onClick={handleCheckPaymentNow} disabled={checkingPayment} style={{ ...styles.acao, marginTop: '8px' }}>{checkingPayment ? 'Consultando…' : 'Reconferir na Efí'}</button>}
                  </div>
                  <div style={styles.formGroup}>
                    <label htmlFor="pedido-producao" style={styles.label}>Produção</label>
                    <select id="pedido-producao" value={productionStatus} onChange={(e) => { setProductionStatus(e.target.value); marcar('productionStatus'); }} style={styles.select}>
                      <option value="ETAPA_1">Etapa 1 (Pessoa)</option>
                      <option value="ETAPA_2">Etapa 2 (História)</option>
                      <option value="ETAPA_3">Etapa 3 (Som)</option>
                      <option value="ETAPA_4">Etapa 4 (Revisão)</option>
                      <option value="LETRA_GERADA">Letra gerada</option>
                      <option value="LETRA_APROVADA">Letra aprovada</option>
                      <option value="EM_PRODUCAO">Em produção</option>
                      <option value="GERANDO_AUDIO">Gerando áudio</option>
                      <option value="AUDIO_GERADO">Áudio gerado</option>
                      <option value="FINALIZADO">Finalizado</option>
                    </select>
                  </div>
                  {[
                    ['audioUrl', 'Link da música 1', audioUrl, setAudioUrl],
                    ['audioUrl2', 'Link da música 2', audioUrl2, setAudioUrl2],
                    ['videoUrl', 'Link do vídeo', videoUrl, setVideoUrl],
                  ].map(([campo, rotulo, valor, mudar]) => (
                    <div key={campo} style={styles.formGroup}>
                      <label htmlFor={`pedido-${campo}`} style={styles.label}>{rotulo}</label>
                      <input id={`pedido-${campo}`} type="url" value={valor} onChange={(e) => { mudar(e.target.value); marcar(campo); }} placeholder="https://..." style={styles.input} />
                    </div>
                  ))}
                  <button type="button" onClick={handleResetVideo} disabled={updating} style={{ ...styles.acao, color: '#b91c1c', borderColor: '#fecaca' }}>Zerar vídeo e fotos</button>
                </Recolhido>
                <Recolhido titulo="Conta do cliente e origem" aoAbrir={() => { if (!accounts.length && !loadingAccounts) fetchAccounts(); }}>
                  {loadingAccounts && <p style={styles.aviso}>Carregando contas…</p>}
              {(() => {
                const linkedUser = accounts.find(u => u.id === orderUserId);
                const orderEmail = (order.customerEmail || '').toLowerCase().trim();
                const orderPhoneDigits = (order.customerPhone || '').replace(/\D/g, '');
                const suggestedUser = !orderUserId && accounts.find(u => {
                  const uEmail = (u.email || '').toLowerCase().trim();
                  const uPhoneDigits = (u.phone || '').replace(/\D/g, '');
                  if (orderEmail && uEmail === orderEmail) return true;
                  if (orderPhoneDigits && uPhoneDigits && (uPhoneDigits.endsWith(orderPhoneDigits) || orderPhoneDigits.endsWith(uPhoneDigits))) return true;
                  return false;
                });

                const filteredAccountsForSearch = accounts.filter(u => {
                  if (!accountSearchQuery) return true;
                  const q = accountSearchQuery.toLowerCase();
                  return (u.email || '').toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q) || (u.phone || '').includes(q);
                });

                return (
                  <div style={{
                    marginTop: '10px',
                    marginBottom: '12px',
                    padding: '12px 16px',
                    borderRadius: '10px',
                    background: orderUserId ? '#f0fdf4' : '#fffbeb',
                    border: orderUserId ? '1.5px solid #86efac' : '1.5px solid #fde68a'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '1.1rem' }}>
                          {orderUserId ? '👤' : '⚠️'}
                        </span>
                        <div>
                          <div style={{ fontSize: '0.86rem', fontWeight: '800', color: orderUserId ? '#166534' : '#92400e' }}>
                            {orderUserId
                              ? `Conta Vinculada: ${linkedUser ? `${linkedUser.email} ${linkedUser.name ? `(${linkedUser.name})` : ''}` : `ID: ${orderUserId}`}`
                              : 'Pedido Avulso (Não vinculado a nenhuma conta de usuário)'}
                          </div>
                          {orderUserId && linkedUser && (
                            <div style={{ fontSize: '0.74rem', color: '#15803d' }}>
                              {linkedUser.orders?.length || 0} música(s) associada(s) à conta
                            </div>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        {orderUserId ? (
                          <button
                            type="button"
                            onClick={handleUnlinkOrderFromUser}
                            disabled={linkingAccountBusy}
                            style={{
                              padding: '5px 12px',
                              borderRadius: '6px',
                              border: '1px solid #fca5a5',
                              background: '#fef2f2',
                              color: '#dc2626',
                              fontSize: '0.78rem',
                              fontWeight: '700',
                              cursor: linkingAccountBusy ? 'default' : 'pointer'
                            }}
                            title="Remover vínculo deste pedido com a conta"
                          >
                            {linkingAccountBusy ? 'Aguarde...' : 'Desvincular Conta'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setShowAccountSelector(prev => !prev)}
                            style={{
                              padding: '6px 14px',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e1',
                              background: '#ffffff',
                              color: '#334155',
                              fontSize: '0.78rem',
                              fontWeight: '700',
                              cursor: 'pointer'
                            }}
                          >
                            {showAccountSelector ? '✕ Fechar Seleção' : '🔗 Vincular a uma Conta'}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Sugestão Rápida se encontrar conta pelo e-mail ou telefone do pedido */}
                    {suggestedUser && !orderUserId && (
                      <div style={{
                        marginTop: '10px',
                        padding: '8px 12px',
                        borderRadius: '6px',
                        background: '#eff6ff',
                        border: '1px solid #bfdbfe',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '6px'
                      }}>
                        <span style={{ fontSize: '0.8rem', color: '#1e40af' }}>
                          💡 <strong>Conta sugerida encontrada:</strong> {suggestedUser.email} {suggestedUser.name ? `(${suggestedUser.name})` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleLinkOrderToUser(suggestedUser.id)}
                          disabled={linkingAccountBusy}
                          style={{
                            padding: '5px 12px',
                            borderRadius: '4px',
                            border: 'none',
                            background: '#2563eb',
                            color: '#ffffff',
                            fontSize: '0.76rem',
                            fontWeight: '700',
                            cursor: linkingAccountBusy ? 'default' : 'pointer'
                          }}
                        >
                          {linkingAccountBusy ? 'Vinculando...' : '⚡ Vincular a esta conta agora'}
                        </button>
                      </div>
                    )}

                    {/* Caixa de seleção/busca manual de conta */}
                    {showAccountSelector && !orderUserId && (
                      <div style={{
                        marginTop: '12px',
                        padding: '12px',
                        background: '#ffffff',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px'
                      }}>
                        <div style={{ fontSize: '0.82rem', fontWeight: '700', color: '#0f172a', marginBottom: '8px' }}>
                          Selecione a conta cadastrada para vincular este pedido:
                        </div>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                          <input
                            type="text"
                            placeholder="Buscar conta por e-mail, nome..."
                            value={accountSearchQuery}
                            onChange={(e) => setAccountSearchQuery(e.target.value)}
                            style={{
                              flex: 1,
                              minWidth: '200px',
                              padding: '8px 10px',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e1',
                              fontSize: '0.82rem'
                            }}
                          />
                          <select
                            value={selectedAccountUserId}
                            onChange={(e) => setSelectedAccountUserId(e.target.value)}
                            style={{
                              flex: 2,
                              minWidth: '220px',
                              padding: '8px 10px',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e1',
                              fontSize: '0.82rem',
                              fontWeight: '600'
                            }}
                          >
                            <option value="">Selecione uma conta ({filteredAccountsForSearch.length} disponíveis)...</option>
                            {filteredAccountsForSearch.map(acc => (
                              <option key={acc.id} value={acc.id}>
                                {acc.email} {acc.name ? `(${acc.name})` : ''} ({acc.orders?.length || 0} música(s))
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleLinkOrderToUser(selectedAccountUserId)}
                            disabled={linkingAccountBusy || !selectedAccountUserId}
                            style={{
                              padding: '8px 16px',
                              borderRadius: '6px',
                              border: 'none',
                              background: '#2563eb',
                              color: '#ffffff',
                              fontSize: '0.82rem',
                              fontWeight: '700',
                              cursor: linkingAccountBusy || !selectedAccountUserId ? 'default' : 'pointer',
                              opacity: !selectedAccountUserId ? 0.6 : 1
                            }}
                          >
                            {linkingAccountBusy ? 'Vinculando...' : 'Confirmar Vínculo'}
                          </button>
                        </div>
                      </div>
                    )}

                    {accountLinkingMsg && (
                      <div style={{
                        marginTop: '8px',
                        fontSize: '0.82rem',
                        fontWeight: '600',
                        color: accountLinkingMsg.startsWith('✅') ? '#16a34a' : '#dc2626'
                      }}>
                        {accountLinkingMsg}
                      </div>
                    )}
                  </div>
                );
              })()}
              {(() => {
                const platKey = getOrderPlatform(order);
                const pInfo = PLATFORMS[platKey] || PLATFORMS.facebook_ads;
                return (
                  <div style={{ marginTop: '6px', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <PlatformIcon order={order} size={16} showLabel={true} />
                    {order.utmCampaign && (
                      <span style={{ fontSize: '0.75rem', color: '#475569', backgroundColor: '#f1f5f9', padding: '3px 8px', borderRadius: '4px', border: '1px solid #e2e8f0' }}>
                        Campanha: <strong>{order.utmCampaign}</strong>
                      </span>
                    )}
                    {order.trafficSource ? (
                      <span style={{ fontSize: '0.72rem', color: '#059669', fontWeight: '600' }}>
                        ✓ Rastreamento direto
                      </span>
                    ) : (
                      <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        (Atribuição histórica)
                      </span>
                    )}
                  </div>
                );
              })()}
                </Recolhido>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px' }}>
                  <Link href={`/admin?tab=REMIX&orderId=${orderId}`} style={styles.acao}>Remixar / mudar ritmo</Link>
                  <button type="button" onClick={handleCopyImpactLink} style={styles.acao}>{copiedImpactLink ? '✓ Link copiado' : 'Copiar link de impacto'}</button>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>

      {/* Fixa no rodapé: no celular o botão de salvar ficava no fim de um formulário enorme. */}
      {(temAlteracao || successMsg) && (
        <div style={styles.barra}>
          <span role="status" style={{ fontSize: '0.88rem', fontWeight: 700, color: successMsg.startsWith('❌') ? '#fca5a5' : '#fff' }}>{successMsg || 'Alterações não salvas'}</span>
          {temAlteracao && (
            <button type="button" onClick={() => handleSaveOrder()} disabled={updating} style={{ ...styles.acao, background: '#fff', borderColor: '#fff', color: '#0f172a', padding: '11px 22px' }}>{updating ? 'Salvando…' : 'Salvar'}</button>
          )}
        </div>
      )}
    </div>
  );
}

/** Seção fechada: só monta (e só consulta o servidor) quando é aberta pela primeira vez. */
function Recolhido({ titulo, aoAbrir, children }) {
  const [montado, setMontado] = useState(false);
  return (
    <details style={{ borderTop: '1px solid #e2e8f0' }} onToggle={(e) => { if (e.currentTarget.open && !montado) { setMontado(true); aoAbrir?.(); } }}>
      <summary style={{ cursor: 'pointer', padding: '13px 0', fontSize: '0.92rem', fontWeight: 700, color: '#334155' }}>{titulo}</summary>
      {montado && <div style={{ paddingBottom: '14px' }}>{children}</div>}
    </details>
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
    maxWidth: '100vw',
    overflowX: 'hidden',
    boxSizing: 'border-box',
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
  },
  backLink: {
    color: '#475569',
    fontSize: '0.9rem',
    fontWeight: '700',
    textDecoration: 'none',
  },
  selo: { fontSize: '0.76rem', fontWeight: 800, padding: '3px 9px', borderRadius: '6px' },
  acao: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', minHeight: '42px', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', fontSize: '0.86rem', fontWeight: 700, textDecoration: 'none', textAlign: 'center', cursor: 'pointer' },
  botoesRotulo: { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px' },
  acaoForte: { background: '#0f172a', borderColor: '#0f172a', color: '#fff' },
  copiar: { border: 'none', background: 'none', color: '#6d28d9', fontSize: '0.84rem', fontWeight: 700, padding: '6px 0 6px 12px', cursor: 'pointer' },
  linhaRotulo: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' },
  aviso: { margin: '8px 0', fontSize: '0.84rem', color: '#475569' },
  barra: { position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', minHeight: '64px', boxSizing: 'border-box', padding: '10px 16px calc(10px + env(safe-area-inset-bottom))', background: '#0f172a', color: '#fff' },
  card: {
    padding: '22px',
    backgroundColor: '#ffffff',
    borderRadius: '14px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
    marginBottom: '24px',
    minWidth: 0,
    maxWidth: '100%',
    boxSizing: 'border-box',
    overflow: 'hidden',
  },
  cardTitle: {
    fontSize: '1.15rem',
    fontWeight: '800',
    color: '#0f172a',
    margin: '0 0 14px',
  },
  formGroup: {
    marginBottom: '16px',
  },
  label: {
    fontSize: '0.85rem',
    fontWeight: '700',
    color: '#475569',
    marginBottom: '6px',
    display: 'block',
  },
  input: {
    width: '100%',
    maxWidth: '100%',
    boxSizing: 'border-box',
    padding: '10px 14px',
    backgroundColor: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    color: '#0f172a',
    fontSize: '0.9rem',
    outline: 'none',
  },
  select: {
    width: '100%',
    maxWidth: '100%',
    boxSizing: 'border-box',
    padding: '10px 14px',
    backgroundColor: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    color: '#0f172a',
    fontSize: '0.9rem',
    outline: 'none',
    cursor: 'pointer',
  },
  textarea: {
    width: '100%',
    maxWidth: '100%',
    boxSizing: 'border-box',
    padding: '12px 14px',
    backgroundColor: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    color: '#0f172a',
    fontSize: '0.9rem',
    outline: 'none',
    resize: 'vertical',
  },
};
