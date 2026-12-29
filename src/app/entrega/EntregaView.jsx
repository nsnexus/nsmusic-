'use client';

import PedidoNaoEncontrado from '@/components/PedidoNaoEncontrado';
import React, { useState, useEffect, useRef, Suspense } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { primeAudioContext } from '@/lib/audioContext';
import { AUDIO_CACHE_VERSION } from '@/lib/audioCacheVersion';
import PixQrCode from '@/components/PixQrCode';
import ProductWorkspace from '@/components/delivery/ProductWorkspace';
import PlaybackAddonCard from '@/components/PlaybackAddonCard';
import KaraokeAddonCard from '@/components/KaraokeAddonCard';
import CartaAddonCard from '@/components/CartaAddonCard';
import RetrospectivaAddonCard from '@/components/RetrospectivaAddonCard';
import VozClienteAddonCard from '@/components/VozClienteAddonCard';
import BannerLinkPresente from '@/components/BannerLinkPresente';
import { giftTrackIndex } from '@/lib/giftShare';
import { requestPixCharge } from '@/lib/pixCheckout';
import { pixLocalAindaValido, PIX_CLIENT_MAX_AGE_MS } from '@/lib/pixValidade';
import { compressImage } from '@/lib/imageCompress';
import { mapWithConcurrency } from '@/lib/videoUploadQueue';
import { aplicarPatchNoPedido } from '@/lib/pedidoIrmao';
import { enviarFotosEmSerie, enviarUmaFoto } from '@/lib/envioFotos';
import { getPriceForSku, faixasDeImpacto } from '@/lib/pricing';
import { markPreviewListened } from '@/lib/previewTracking';
import { isInAppBrowser, isIOS, isAndroid, getChromeIntentUrl } from '@/lib/inAppBrowser';
import { DOMINIO_CANONICO } from '@/lib/siteUrl';
import { IconeMusica, IconeCarta, IconeVideo, IconeRetrospectiva, IconeWhatsApp, NotasDecorativas } from '@/components/AppIcons';
import { Lock, Check, Copy, Share2, Eye, Download, RefreshCw, Sparkles, ExternalLink, Camera, Music, Headphones, Volume2, FileText, CheckCircle2, MessageCircle } from 'lucide-react';
import { styles } from './entregaStyles';
import { useWhatsappSuporte, linkWhatsapp } from '@/lib/useWhatsappSuporte';
import { usePromoverAudio } from '@/lib/usePromoverAudio';
import { identifyTikTok, trackTikTok } from '@/lib/tiktokPixel';
import { trackGooglePurchase } from '@/lib/googleAds';
import { trackFbPurchase } from '@/lib/metaPixel';
import { isOrderFromMeta, isOrderFromTikTok } from '@/lib/trafficSource';
import { seloRedes, SeloRedesEstilo } from '@/lib/deliveryPackages';
import OfertaLivroInfantil from '@/components/delivery/OfertaLivroInfantil';
import ReceberPeloWhatsapp from '@/components/delivery/ReceberPeloWhatsapp';
import { useNovaVersaoGravando } from '@/components/delivery/useNovaVersaoGravando';
import DeliveryExperience from '@/components/delivery/DeliveryExperience';
import InAppBrowserBanner from '@/components/delivery/InAppBrowserBanner';
import CartaoStripe from '@/components/pagamento/CartaoStripe';
import { copiarTexto, selecionarCampo } from '@/lib/copiarTexto';
import { pedidoEhGeracaoExtra } from '@/lib/geracoesExtrasRegras';

// Otimização de bundle: carregamento sob demanda dos editores e modais pesados
const VideoEditor = dynamic(() => import('@/components/delivery/VideoEditor'), { ssr: false });
const CoverCropperModal = dynamic(() => import('@/components/delivery/CoverCropperModal'), { ssr: false });
const PreviaEncerradaModal = dynamic(() => import('@/components/delivery/PreviaEncerradaModal'), { ssr: false });
const IosInAppDownloadModal = dynamic(() => import('@/components/delivery/IosInAppDownloadModal'), { ssr: false });

function refreshDelivery() { window.location.reload(); }

/**
 * Tarja de prévia limitada, exibida DENTRO do card de cada versão.
 *
 * Antes existia um aviso único embaixo dos dois players. Quem parava no player da Versão 2 — que é
 * onde a maioria para, por ser o último — não via que o corte de 60s valia para ela também, e
 * abria o WhatsApp achando que o arquivo tinha vindo quebrado.
 */
function AvisoPrevia60s() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '9px',
        marginTop: '12px',
        padding: '10px 13px',
        backgroundColor: '#fffbeb',
        border: '1px solid #fde68a',
        borderRadius: '12px',
      }}
    >
      <Lock size={15} color="#92400e" aria-hidden="true" style={{ flexShrink: 0 }} />
      <p style={{ margin: 0, fontSize: '0.79rem', color: '#92400e', fontWeight: '700', lineHeight: 1.4 }}>
        Prévia de 60 segundos. O pagamento libera as 2 músicas completas em MP3 HD.
      </p>
    </div>
  );
}

function EntregaContent() {
  // Número do suporte vem da configuração editável no painel (src/lib/configSite.js), não do código.
  const whatsappSuporte = useWhatsappSuporte();

  const searchParams = useSearchParams();
  const orderId = searchParams.get('orderId') || searchParams.get('id');
  const promo = searchParams.get('promo');
  const stripeSessionId = searchParams.get('session_id') || searchParams.get('payment_intent');
  const paidParam = searchParams.get('paid');
  const infinitePaySlug = searchParams.get('slug') || searchParams.get('invoice_slug');
  const infinitePayTransactionNsu = searchParams.get('transaction_nsu');
  const infinitePayOrderNsu = searchParams.get('order_nsu');
  const [isPayingCard, setIsPayingCard] = useState(false);
  const [cardError, setCardError] = useState('');
  const [cartaoSku, setCartaoSku] = useState(null);

  const [loading, setLoading] = useState(true);
  // 'lento': a consulta passou de alguns segundos; 'falhou': esgotou as tentativas sem resposta do
  // servidor (diferente de 404, que é pedido inexistente). Ver fetchOrder.
  const [cargaPedido, setCargaPedido] = useState('ok');
  const [tentarDeNovo, setTentarDeNovo] = useState(0);
  const [order, setOrder] = useState(null);
  const [copied, setCopied] = useState(false);
  const [mounted, setMounted] = useState(false);

  // Enquanto o pedido estiver com a URL temporaria da Kie.ai (audiostream), pede a troca pela
  // definitiva por tras da tela. O cliente segue ouvindo o stream, que funciona nos primeiros
  // minutos; o onSnapshot abaixo troca a fonte do player sozinho quando a definitiva chegar.
  usePromoverAudio(orderId, order, (newAudioFiles) => {
    if (Array.isArray(newAudioFiles) && newAudioFiles.length > 0) {
      setOrder(prev => prev ? { ...prev, audioFiles: newAudioFiles, audioUrl: newAudioFiles[0] } : prev);
    }
  });

  // Estados do Checkout PIX para pedidos pendentes
  const [pixInfo, setPixInfo] = useState({ qrCode: '', qrCodeBase64: '', paymentId: '' });
  const [pendingVideoPix, setPendingVideoPix] = useState(false);
  const [videoPixInfo, setVideoPixInfo] = useState({ qrCode: '', qrCodeBase64: '', paymentId: '' });
  const [pixLoading, setPixLoading] = useState(false);
  // Falha na geração do PIX principal. Além de mostrar o motivo na tela, é o que trava a retentativa
  // automática (ver o useEffect de geração) — sem isso o erro entra em laço infinito.
  const [pixError, setPixError] = useState('');
  const [pixCopied, setPixCopied] = useState(false);
  const [isPaidState, setIsPaidState] = useState(false);

  // Mapeamento e separação de 1ª e 2ª geração para abas e extras independentes
  const [selectedGenTab, setSelectedGenTab] = useState(null); // 'first' | 'second'
  const isSecondGen = Boolean(order?.parentOrderId || order?.origem === 'segunda_geracao' || order?.isSecondGeneration);
  const firstGenOrder = isSecondGen ? (order?.relatedOrder || null) : order;
  const secondGenOrder = isSecondGen ? order : (order?.relatedOrder || null);
  const hasSecondGen = Boolean(secondGenOrder);

  const activeGenTab = selectedGenTab !== null ? selectedGenTab : (isSecondGen ? 'second' : 'first');
  const activeOrder = (activeGenTab === 'second' && secondGenOrder) ? secondGenOrder : (firstGenOrder || order);
  const activeOrderId = activeOrder?.id || activeOrder?.orderNumber || orderId;
  // Conferência manual de pagamento (pedido 20/09/2026). O polling automático só roda enquanto a
  // aba está aberta; quem paga pelo app do banco e volta depois ficava sem nenhuma forma de
  // destravar sozinho — eram 4 pagamentos presos por dia, alguns por mais de um dia.
  const [checandoPagamento, setChecandoPagamento] = useState(false);
  const [checagemMsg, setChecagemMsg] = useState('');
  // Navegador embutido de app (WhatsApp/Instagram/...) bloqueia download sem avisar — relato de
  // clientes em 20/09/2026 ("não consigo baixar as músicas"). Só dá pra saber depois da hidratação,
  // por isso vive em estado e não numa constante de render.
  const [navegadorInApp, setNavegadorInApp] = useState(false);
  const [linkPaginaCopiado, setLinkPaginaCopiado] = useState(false);

  useEffect(() => {
    setNavegadorInApp(isInAppBrowser());
  }, []);
  // Verificação automática de comprovante por IA (provisória — ver src/lib/receiptVerification.js).
  // 'idle' | 'uploading' | 'failed' — some depois de aprovado, pois a UI já muda pra "pago" via
  // onSnapshot assim que applyPaymentApproval grava o pedido.
  const [receiptStatus, setReceiptStatus] = useState('idle');
  const receiptInputRef = useRef(null);
  const [pixPollingTimedOut, setPixPollingTimedOut] = useState(false);
  const [videoPixPollingTimedOut, setVideoPixPollingTimedOut] = useState(false);
  // Máximo de tentativas do polling ativo (Efí + fallback Firestore): 150 × 4s = 10min. Depois disso
  // o onSnapshot em tempo real (ver useEffect abaixo) continua sendo a rede de segurança — só o
  // polling ativo para, para não rodar para sempre com a aba aberta (frontend.md). Auditoria de
  // fechamento, 2026-08-02.
  const PIX_POLLING_MAX_ATTEMPTS = 150;

  // Tentativas de CRIAR a cobrança (não confundir com o polling acima, que só consulta). A chamada à
  // Efí falha de forma intermitente e insistir resolve na prática — 3 tentativas com espera de 1,5s
  // e 3s cobrem isso sem deixar o cliente esperando demais quando a falha é real.
  const MAX_PIX_ATTEMPTS = 3;

  // Estados para Vídeo Homenagem com Fotos
  const [selectedPhotos, setSelectedPhotos] = useState([]);
  const [existingPhotos, setExistingPhotos] = useState([]);
  const [newPhotoFiles, setNewPhotoFiles] = useState([]);
  const ordemFotosSeq = useRef(0); // ver handleMoveVideoPhoto
  const [selectedVideoTrack, setSelectedVideoTrack] = useState('v1'); // 'v1' ou 'v2'
  const [photoError, setPhotoError] = useState('');
  const [isUploadingPhotos, setIsUploadingPhotos] = useState(false);
  // Envio das fotos do vídeo (separado da geração do vídeo, que também usa isUploadingPhotos):
  // a tela mostra um aviso por cima e só libera quando todas subirem (30/11/2026: a grade e os
  // avisos "Fotos prontas" piscavam a cada foto enviada).
  const [envioFotos, setEnvioFotos] = useState(null);
  const [uploadProgressMsg, setUploadProgressMsg] = useState('');

  // Edição da foto de capa — pedido 11/09/2026 ("cliente poder editar a foto de capa dele").
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [cropperModalOpen, setCropperModalOpen] = useState(false);
  const [cropperImageSrc, setCropperImageSrc] = useState(null);

  const handleOpenCropperWithCurrent = () => {
    const currentCover = activeOrder?.coverUrl || order?.coverUrl;
    if (currentCover) {
      const proxiedUrl = typeof currentCover === 'string' && currentCover.startsWith('http')
        ? `/api/image-proxy?url=${encodeURIComponent(currentCover)}`
        : currentCover;
      setCropperImageSrc(proxiedUrl);
      setCropperModalOpen(true);
    }
  };

  const handleCoverSelect = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type?.startsWith('image/') && !file.name?.match(/\.(jpe?g|png|webp|heic|heif|gif)$/i)) {
      setCoverUploadError('Escolha um arquivo de imagem.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setCoverUploadError('A imagem é muito grande. Escolha uma de até 25MB.');
      return;
    }
    setCoverUploadError('');

    try {
      // URL.createObjectURL é instantâneo e não trava o navegador móvel com strings gigantes em base64
      const objectUrl = URL.createObjectURL(file);
      setCropperImageSrc(objectUrl);
      setCropperModalOpen(true);
    } catch (err) {
      const reader = new FileReader();
      reader.onload = (evt) => {
        setCropperImageSrc(evt.target.result);
        setCropperModalOpen(true);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveCroppedCover = async (croppedBlob) => {
    const targetOrderId = activeOrder?.id || activeOrderId || order?.id || orderId;
    if (!croppedBlob || !targetOrderId) return;
    setCoverUploadError('');
    setIsUploadingCover(true);
    try {
      const uploadData = new FormData();
      uploadData.append('file', croppedBlob, 'capa.jpg');
      const uploadRes = await fetch(`/api/media/upload?folder=photos&orderId=${encodeURIComponent(targetOrderId)}`, {
        method: 'POST',
        body: uploadData
      });
      if (!uploadRes.ok) throw new Error('Falha no upload da foto de capa');
      const resJson = await uploadRes.json();
      if (!resJson?.url) throw new Error('URL da foto não retornada');
      const url = resJson.url;
      const updateRes = await fetch('/api/orders/client-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: targetOrderId, coverUrl: url })
      });
      if (!updateRes.ok) throw new Error('Falha ao salvar a nova foto de capa no pedido');
      setOrder(prev => {
        if (!prev) return prev;
        if (activeGenTab === 'second' && !isSecondGen) {
          return {
            ...prev,
            relatedOrder: prev.relatedOrder ? { ...prev.relatedOrder, coverUrl: url } : prev.relatedOrder
          };
        }
        return { ...prev, coverUrl: url };
      });
      setCropperModalOpen(false);
    } catch (err) {
      console.error('[entrega] Falha ao trocar a foto de capa:', err?.message);
      setCoverUploadError('Não foi possível trocar a foto agora. Tente novamente.');
    } finally {
      setIsUploadingCover(false);
    }
  };
  const [coverUploadError, setCoverUploadError] = useState('');

  // Processa e normaliza imagem para JPEG compatível com todos os navegadores (incluindo iPhone HEIC/PNG)
  const processImageToJpeg = (file) => {
    return new Promise((resolve) => {
      try {
        if (!file || (!file.type?.startsWith('image/') && !file.name?.match(/\.(jpe?g|png|webp|heic|heif|gif)$/i))) {
          return resolve(file);
        }
        const reader = new FileReader();
        reader.onload = (e) => {
          const img = new window.Image();
          img.onload = () => {
            try {
              const canvas = document.createElement('canvas');
              const MAX_DIM = 1200;
              let width = img.width;
              let height = img.height;
              if (width > height && width > MAX_DIM) {
                height = Math.round((height * MAX_DIM) / width);
                width = MAX_DIM;
              } else if (height > MAX_DIM) {
                width = Math.round((width * MAX_DIM) / height);
                height = MAX_DIM;
              }
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext('2d');
              if (!ctx) return resolve(file);
              ctx.drawImage(img, 0, 0, width, height);
              canvas.toBlob((blob) => {
                if (blob) {
                  resolve(new File([blob], 'capa.jpg', { type: 'image/jpeg' }));
                } else {
                  resolve(file);
                }
              }, 'image/jpeg', 0.85);
            } catch (canvasErr) {
              resolve(file);
            }
          };
          img.onerror = () => resolve(file);
          img.src = e.target.result;
        };
        reader.onerror = () => resolve(file);
        reader.readAsDataURL(file);
      } catch (err) {
        resolve(file);
      }
    });
  };

  const handleCoverChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // permite escolher o MESMO arquivo de novo depois (ex: tentar de novo após erro)
    const targetOrderId = activeOrder?.id || activeOrderId || order?.id || orderId;
    if (!file || !targetOrderId) return;

    if (!file.type?.startsWith('image/') && !file.name?.match(/\.(jpe?g|png|webp|heic|heif|gif)$/i)) {
      setCoverUploadError('Escolha um arquivo de imagem.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setCoverUploadError('A imagem é muito grande. Escolha uma de até 15MB.');
      return;
    }

    setCoverUploadError('');
    setIsUploadingCover(true);
    try {
      const arquivo = await processImageToJpeg(file);
      const uploadData = new FormData();
      uploadData.append('file', arquivo, 'capa.jpg');
      const uploadRes = await fetch(`/api/media/upload?folder=photos&orderId=${encodeURIComponent(targetOrderId)}`, {
        method: 'POST',
        body: uploadData
      });
      if (!uploadRes.ok) {
        throw new Error('Falha no upload da foto de capa');
      }
      const resJson = await uploadRes.json();
      if (!resJson?.url) {
        throw new Error('URL da foto não retornada');
      }
      const url = resJson.url;

      const updateRes = await fetch('/api/orders/client-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: targetOrderId, coverUrl: url })
      });
      if (!updateRes.ok) {
        throw new Error('Falha ao salvar a nova foto de capa no pedido');
      }
      setOrder(prev => {
        if (!prev) return prev;
        if (activeGenTab === 'second' && !isSecondGen) {
          return {
            ...prev,
            relatedOrder: prev.relatedOrder ? { ...prev.relatedOrder, coverUrl: url } : prev.relatedOrder
          };
        }
        return { ...prev, coverUrl: url };
      });
    } catch (err) {
      console.error('[entrega] Falha ao trocar a foto de capa:', err?.message);
      setCoverUploadError('Não foi possível trocar a foto agora. Tente novamente.');
    } finally {
      setIsUploadingCover(false);
    }
  };

  // Sincroniza fotos salvas do pedido no Firestore quando carregado ou ao alternar abas
  useEffect(() => {
    const targetPhotos = activeOrder?.slideshowImages || order?.slideshowImages;
    if (targetPhotos && Array.isArray(targetPhotos)) {
      setExistingPhotos(targetPhotos);
    } else {
      setExistingPhotos([]);
    }
  }, [activeGenTab, activeOrder?.id, activeOrder?.slideshowImages, order?.slideshowImages]);

  // Abas dos produtos depois de pago (pedido 04/09/2026) — antes tudo ficava empilhado numa rolagem
  // só; 'musica' cobre também o Playback (instrumental), por ser derivado da mesma faixa.
  const [abaProduto, setAbaProduto] = useState('musica');
  const [selectedPackage, setSelectedPackage] = useState('combo'); // 'combo' (16.89 pré-selecionado por padrão)
  const [hasVideoAccessState, setHasVideoAccessState] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Ao retornar do checkout da Stripe ou InfinitePay (Cartão/Checkout), consulta e aprova imediatamente
  useEffect(() => {
    if (orderId && (stripeSessionId || paidParam === 'stripe' || paidParam === 'infinitepay' || infinitePaySlug)) {
      const verifyCheckout = async () => {
        try {
          const pid = stripeSessionId || (infinitePaySlug ? `inf_${infinitePaySlug}` : order?.paymentIntentId);
          let url = `/api/payments/status?orderId=${encodeURIComponent(orderId)}`;
          if (pid) url += `&paymentId=${encodeURIComponent(pid)}`;
          if (infinitePaySlug) url += `&slug=${encodeURIComponent(infinitePaySlug)}`;
          if (infinitePayTransactionNsu) url += `&transaction_nsu=${encodeURIComponent(infinitePayTransactionNsu)}`;
          if (infinitePayOrderNsu) url += `&order_nsu=${encodeURIComponent(infinitePayOrderNsu)}`;
          if (paidParam) url += `&paid=${encodeURIComponent(paidParam)}`;
          const res = await fetch(url);
          if (res.ok) {
            const data = await res.json();
            if (data.status === 'approved' || data.status === 'PAGO' || data.status === 'PAGAMENTO_APROVADO') {
              setIsPaidState(true);
              setOrder((prev) => (prev ? { ...prev, paymentStatus: 'PAGAMENTO_APROVADO' } : prev));
            }
          }
        } catch (e) {
          console.warn('[entrega] Erro ao verificar retorno do checkout:', e);
        }
      };
      verifyCheckout();
    }
  }, [orderId, stripeSessionId, paidParam, infinitePaySlug, order?.paymentIntentId]);


  // O QR dinâmico de vídeo tem a mesma validade de 1h que o da música.
  // Nunca recuperar do celular um QR antigo sem data (versões legadas) ou
  // com mais de 55min: bancos deixam de localizar a cobrança vencida.
  useEffect(() => {
    if (mounted && orderId && typeof window !== 'undefined') {
      try {
        const key = `videoPixInfo_${orderId}`;
        const stored = localStorage.getItem(key);
        if (stored) {
          const data = JSON.parse(stored);
          if (pixLocalAindaValido(data)) {
            setVideoPixInfo(data);
          } else {
            localStorage.removeItem(key);
            setVideoPixInfo({ qrCode: '', qrCodeBase64: '', paymentId: '' });
          }
        }
      } catch (e) {
        console.warn('Erro ao carregar videoPixInfo do localStorage:', e);
        try { localStorage.removeItem(`videoPixInfo_${orderId}`); } catch { /* armazenamento bloqueado */ }
      }
    }
  }, [mounted, orderId]);

  // Limpa videoPixInfo do localStorage quando pagamento de vídeo é confirmado
  useEffect(() => {
    if (order?.videoAddonPaid && typeof window !== 'undefined' && orderId) {
      localStorage.removeItem(`videoPixInfo_${orderId}`);
    }
  }, [order?.videoAddonPaid, orderId]);

  // Recupera o pixInfo da MÚSICA do localStorage ao carregar — mesma idempotência que já existia
  // para o vídeo (acima), agora também para a cobrança principal.
  //
  // Causa raiz de um incidente real (2026-08-13): sem isso, TODO recarregamento da página (celular
  // em segundo plano recarrega a aba com frequência) zerava pixInfo de volta para { qrCode: '' },
  // e o efeito de geração automática (mais abaixo) via isso como "nunca gerou PIX" e criava uma
  // cobrança NOVA na Efí — abandonando a anterior, que ficava pendurada — e reiniciava o polling do
  // zero para essa nova cobrança. Um único cliente com a aba reabrindo sozinha ao longo da madrugada
  // gerou uma sequência longa de cobranças e consultas repetidas à Efí, visível no painel deles,
  // possivelmente estourando limite de taxa da conta e explicando falhas de PIX em OUTROS pedidos.
  // A cobrança Pix expira na Efí (PIX_VALIDADE_SEGUNDOS em src/lib/pixValidade.js, hoje 24 h).
  // Restaurar um código já expirado seria pior que gerar um novo — o app do banco recusaria o
  // pagamento sem explicação nenhuma. Margem de 5 min para nunca restaurar algo prestes a expirar
  // no meio da tentativa de pagamento do cliente.
  const PIX_RESTORE_MAX_AGE_MS = PIX_CLIENT_MAX_AGE_MS;

  useEffect(() => {
    if (mounted && orderId && typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(`pixInfo_${orderId}`);
        if (stored) {
          const data = JSON.parse(stored);
          const idade = data?.generatedAt ? Date.now() - new Date(data.generatedAt).getTime() : Infinity;
          if (data?.qrCode && idade < PIX_RESTORE_MAX_AGE_MS) {
            setPixInfo(data);
          } else {
            localStorage.removeItem(`pixInfo_${orderId}`);
          }
        }
      } catch (e) {
        console.warn('Erro ao carregar pixInfo do localStorage:', e);
      }
    }
  }, [mounted, orderId]);

  // Persiste o pixInfo da música assim que uma cobrança é gerada — para o restore acima ter o que
  // recuperar no próximo carregamento da página. generatedAt não vem do servidor (a resposta de
  // /api/payments/create não inclui isso) — é carimbado aqui, no exato momento em que este cliente
  // recebeu a cobrança, tempo suficiente para o guard de expiração acima.
  useEffect(() => {
    if (orderId && pixInfo.qrCode && typeof window !== 'undefined') {
      const paraGravar = pixInfo.generatedAt ? pixInfo : { ...pixInfo, generatedAt: new Date().toISOString() };
      localStorage.setItem(`pixInfo_${orderId}`, JSON.stringify(paraGravar));
    }
  }, [orderId, pixInfo]);

  // Limpa pixInfo do localStorage quando o pagamento é confirmado — mesmo padrão do vídeo
  // (order?.videoAddonPaid acima). Não usa a constante `isPaid`: ela só é declarada mais abaixo
  // neste componente, e referenciá-la aqui em cima quebraria por uso antes da declaração.
  useEffect(() => {
    const paid = order?.paymentStatus === 'PAGAMENTO_APROVADO' || order?.paymentStatus === 'PAGO';
    if (paid && typeof window !== 'undefined' && orderId) {
      localStorage.removeItem(`pixInfo_${orderId}`);
      // Cliente viu o pedido pago: o WhatsApp de "pagamento aprovado" não precisa sair
      // (src/lib/avisosAtrasados.js). Uma vez por visita.
      const chave = `entregaVista_${orderId}`;
      try {
        // Aberto pela equipe (app de atendimento, "Abrir a página do cliente"): não marca como visto,
        // senão a prova de entrega (usada em pedido de devolução) e o aviso de pagamento ficam errados.
        const daEquipe = new URLSearchParams(window.location.search).get('visao') === 'equipe';
        if (!daEquipe && !sessionStorage.getItem(chave)) {
          sessionStorage.setItem(chave, '1');
          fetch('/api/orders/client-update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId, deliveryViewedAt: new Date().toISOString() }),
          }).catch((e) => console.warn('[entrega] Falha ao marcar entrega vista:', e?.message));
        }
      } catch (_) {}
    }
  }, [order?.paymentStatus, orderId]);

  // Controle de acesso dinâmico. NUNCA derivar de searchParams — isso permitia liberar o produto só
  // com a URL /entrega?orderId=X&status=success, sem pagar (ver C-01 no AUDIT_REPORT.md). O parâmetro
  // de URL só pode, no máximo, disparar uma reconsulta ao servidor (ver useEffect de fetchOrder acima).
  const isPaid = isPaidState ||
    order?.paymentStatus === 'PAGAMENTO_APROVADO' ||
    order?.paymentStatus === 'PAGO' ||
    Boolean(order?.isSecondGeneration || order?.extras?.isSecondGeneration || order?.paidSku === 'segunda_geracao_bonus' || order?.extras?.paidSku === 'segunda_geracao_bonus') ||
    order?.relatedOrder?.paymentStatus === 'PAGAMENTO_APROVADO' ||
    order?.relatedOrder?.paymentStatus === 'PAGO';

  const relatedOrderHasAudio = Boolean(
    order?.relatedOrder?.audioUrl ||
    (Array.isArray(order?.relatedOrder?.audioFiles) && order?.relatedOrder?.audioFiles.length > 0) ||
    ['AUDIO_GERADO', 'CONCLUIDO', 'FINALIZADO', 'ENTREGUE'].includes(order?.relatedOrder?.productionStatus)
  );

  const hasFreeSecondGen = Boolean(
    isPaid &&
    !pedidoEhGeracaoExtra(order) &&
    !order?.segundaGeracaoUsada &&
    !order?.extras?.segundaGeracaoUsada &&
    (!order?.relatedOrder || !relatedOrderHasAudio) &&
    !order?.parentOrderId &&
    !order?.extras?.parentOrderId &&
    !order?.isSecondGeneration &&
    !order?.extras?.isSecondGeneration
  );

  // Preço e texto do bloco de pagamento, derivados do pacote escolhido. Aqui é só EXIBIÇÃO — quem
  // cobra é o servidor, a partir do sku (C-05 no AUDIT_REPORT.md). Mas exibir um valor diferente do
  // que o banco pede faz o cliente desistir, então os dois têm que sair do mesmo catálogo.
  // Valor escolhido na escada de impacto — é o que vira a cobrança.
  //
  // Começa no mínimo (só a música), com o Pix desse valor gerado sozinho: ninguém precisa clicar
  // para conseguir pagar. Tentamos abrir sem faixa marcada em 21/09/2026 e o dono do estúdio
  // pediu a volta no mesmo dia — um clique a mais entre chegar na tela e ver o QR custa venda.
  // Quem puxa para cima agora é o selo MAIS ESCOLHIDO na faixa de R$ 16,89, não a ausência de
  // escolha (ver faixasDeImpacto em src/lib/pricing.js).
  const pacotesEntrega = [
    {
      sku: 'audio_only',
      nomePacote: '4 Músicas Personalizadas',
      subtitulo: 'Ideal para quem deseja apenas os arquivos de áudio',
      icone: '🎵',
      valor: getPriceForSku('audio_only') || 9.99,
      desc: 'Estas 2 completas, sem corte + mais 2 liberadas depois do pagamento, com outra letra e outro estilo.',
    },
    {
      sku: 'combo_carta',
      nomePacote: '4 Músicas + 2 Cartas Virtuais',
      subtitulo: 'Uma carta para cada geração',
      icone: '💌',
      valor: getPriceForSku('combo_carta') || 13.90,
      desc: 'Suas 4 músicas + uma carta com envelope, foto e sua assinatura para cada geração: 2 cartas.',
    },
    {
      sku: 'combo',
      nomePacote: '4 Músicas + 2 Vídeos',
      subtitulo: 'Pague uma vez e leve em dobro',
      icone: '🎬',
      valor: getPriceForSku('combo') || 16.90,
      destaque: 'MAIS ESCOLHIDO',
      destaqueClass: 'badge-mais-escolhido',
      destaquePrincipal: true,
      desc: 'Suas 4 músicas + um vídeo com fotos para cada geração (2 vídeos). E 2 cartas virtuais de brinde.',
    },
    {
      sku: 'combo_retrospectiva',
      nomePacote: '4 Músicas + 2 Retrospectivas',
      subtitulo: 'O pacote completo, em dobro',
      icone: '💝',
      valor: getPriceForSku('combo_retrospectiva') || 19.90,
      destaque: 'MAIS COMPLETO',
      destaqueClass: 'badge-mais-completo',
      desc: 'Uma retrospectiva para cada geração (fotos, linha do tempo, contador dos dias, jogos), mais 2 vídeos e 2 cartas.',
    },
    {
      sku: 'combo_voz',
      nomePacote: '4 Músicas + Minha Voz',
      subtitulo: 'Você cantando a música com a sua própria voz',
      icone: '🎙️',
      valor: getPriceForSku('combo_voz') || 24.90,
      destaque: 'EXCLUSIVO IA',
      destaqueClass: 'badge-exclusivo',
      desc: 'Suas 4 músicas cantadas no timbre da sua própria voz através de clonagem vocal por IA. Leva junto a retrospectiva, o vídeo e a carta.',
    },
  ];

  const [valorEscolhido, setValorEscolhido] = useState(() => getPriceForSku('combo') || 16.90);
  const [valorDigitado, setValorDigitado] = useState(() => String(getPriceForSku('combo') || 16.90));

  const escolherFaixa = (valor, explicitSku = null) => {
    setValorEscolhido(valor);
    setValorDigitado(String(valor));
    const pacote = pacotesEntrega.find(p => Math.abs(p.valor - valor) < 0.01);
    const sku = explicitSku || pacote?.sku || 'combo';
    setSelectedPackage(sku);
    if (sku === 'combo_voz') {
      handleGeneratePix('combo_voz', false);
    } else {
      handleGeneratePix('impacto', false, valor);
    }
  };

  const skuDoPacoteAtual = promo === '48h' ? 'recovery_combo_48h'
    : promo === '24h' ? 'recovery_combo_24h'
      : selectedPackage;
  const precoDoPacoteAtual = getPriceForSku(skuDoPacoteAtual) || getPriceForSku('audio_only');
  const DESCRICOES_DE_PACOTE = {
    audio_only: 'para liberar o download das 2 músicas completas sem corte e a página especial de presente!',
    combo: 'para liberar as 2 músicas completas e o Vídeo Homenagem com as suas fotos!',
    combo_carta: 'para liberar as 2 músicas completas e a Carta Virtual!',
    combo_retrospectiva: 'para liberar as 2 músicas completas e a Retrospectiva!',
    combo_voz: 'para liberar as 2 músicas completas e clonar o seu timbre de voz, com retrospectiva, vídeo e carta!',
  };
  const descricaoDoPacoteAtual = DESCRICOES_DE_PACOTE[skuDoPacoteAtual] || DESCRICOES_DE_PACOTE.audio_only;

  // O que o cliente vai pagar de fato: na promoção vale o preço da promoção; fora dela, a faixa
  // escolhida na escada de impacto. Um número só, para tela e cobrança nunca divergirem.
  const valorCobrado = promo ? precoDoPacoteAtual : valorEscolhido;
  // Texto do valor para os lugares que falam da cobrança antes de o cliente escolher a faixa.
  const valorCobradoTexto = typeof valorCobrado === 'number'
    ? `R$ ${valorCobrado.toFixed(2).replace('.', ',')}`
    : '';
  // hasVideoAccess só pode vir de campos confirmados pelo servidor. `selectedPackage` é estado local
  // do React, setado só por clique do usuário (inclusive antes de qualquer pagamento) — usá-lo aqui
  // liberava o vídeo (renderizado e enviado ao Storage inteiramente pelo cliente, sem checagem de
  // servidor no caminho) sem o pedido ter `hasVideoAccess`/`videoAddonPaid` gravado (auditoria de
  // fechamento, 2026-08-02). Pagamento legítimo do combo já grava esses campos via applyPaymentApproval.
  const hasVideoAccess = hasVideoAccessState || order?.hasVideoAccess || order?.videoAddonPaid || order?.videoUrl;
  const [retrospectivaLiberadaLocal, setRetrospectivaLiberadaLocal] = useState(false);
  const [cartaLiberadaLocal, setCartaLiberadaLocal] = useState(false);
  const jaTemRetrospectiva = Boolean(order?.hasRetrospectivaAccess || order?.retrospectivaAddonPaid || retrospectivaLiberadaLocal);
  const jaTemCarta = Boolean(order?.hasCartaAccess || order?.cartaAddonPaid || cartaLiberadaLocal);

  // O evento de Purchase (Facebook Pixel / Meta Ads) NÃO é mais disparado aqui no cliente — movido
  // pro servidor (src/lib/payments.js:applyPaymentApproval, via src/lib/metaCapi.js), no único ponto
  // de aprovação de pagamento. A versão anterior usava localStorage pra não contar a mesma venda duas
  // vezes, mas localStorage é por navegador: o link de entrega chega pelo WhatsApp, o cliente
  // frequentemente reabre no navegador embutido do WhatsApp (contexto diferente de onde pagou), e
  // cada reabertura sem o registro local disparava um Purchase novo. Resultado real (14-19/08/2026):
  // 25 vendas confirmadas no banco, 42 contadas no Pixel. Ver metaCapi.js para o motivo completo.

  // Disparo de Purchase para TikTok Pixel: protegido por localStorage para não duplicar em reloads
  useEffect(() => {
    if (!order || !orderId) return;
    const isPaid = order.paymentStatus === 'PAGO' || order.paymentStatus === 'PAGAMENTO_APROVADO';
    if (!isPaid) return;

    // Disparo de CompletePayment para TikTok Pixel: somente se a venda for atribuída ao TikTok Ads
    const isFromWhatsApp = typeof navigator !== 'undefined' && /WhatsApp/i.test(navigator.userAgent || '');
    const alreadySentTtByServer = Boolean(order.ttPurchaseSent || order.extras?.ttPurchaseSent);
    if (isOrderFromTikTok(order) && !isFromWhatsApp && !alreadySentTtByServer) {
      const purchaseKey = `tt_purchase_${orderId}`;
      if (typeof window !== 'undefined' && !localStorage.getItem(purchaseKey)) {
        localStorage.setItem(purchaseKey, '1');
        identifyTikTok(order.customerPhone, order.customerEmail, orderId);
        const purchaseValue = 9.99;
        const eventId = `purchase_${orderId}_musica`;
        trackTikTok('CompletePayment', {
          contents: [
            {
              content_id: order.sku || 'audio_only',
              content_type: 'product',
              content_name: 'Música Personalizada com IA',
            },
          ],
          value: purchaseValue,
          currency: 'BRL',
        }, { event_id: eventId });
      }
    }

    // Disparo de conversão para Google Ads (se aplicável ao pedido)
    const googleKey = `gads_purchase_init_${orderId}`;
    if (typeof window !== 'undefined' && !localStorage.getItem(googleKey)) {
      localStorage.setItem(googleKey, '1');
      trackGooglePurchase({
        orderId,
        value: typeof order.amount === 'number' ? order.amount : 9.99,
      });
    }

    // Disparo de Purchase para Meta (Facebook Pixel): somente se a venda for atribuída ao Meta/Facebook/Instagram Ads
    const alreadySentMetaByServer = Boolean(order.metaPurchaseSent || order.extras?.metaPurchaseSent);
    if (isOrderFromMeta(order) && !isFromWhatsApp && !alreadySentMetaByServer) {
      const fbPurchaseKey = `fb_purchase_${orderId}`;
      if (typeof window !== 'undefined' && !localStorage.getItem(fbPurchaseKey)) {
        localStorage.setItem(fbPurchaseKey, '1');
        const purchaseValue = 9.99;

        trackFbPurchase({
          orderId,
          value: purchaseValue,
          contentName: 'Música Homenagem Personalizada',
          eventId: `purchase_${orderId}_musica`,
          phone: order.customerPhone,
          email: order.customerEmail,
        });
      }
    }
  }, [order, orderId]);


  useEffect(() => {
    let cancelled = false;

    const fetchWithTimeout = (promise, ms = 8000) => {
      return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), ms))
      ]);
    };

    // O banco às vezes demora (20 s ou mais). Antes, a página desistia em 12 s e mostrava "Não
    // encontramos esse pedido" para pedidos que existem (20/11/2026). Agora: só diz "não encontrado"
    // quando o servidor responde 404; demora ou erro de rede tentam de novo e, no fim, mostram
    // "carregar de novo" em vez de "não encontrado".
    const fetchOrder = async (attempt = 1) => {
      if (!orderId) {
        setLoading(false);
        return;
      }
      const MAX_TENTATIVAS = 3;
      try {
        let data = null;
        let naoExiste = false;
        // 1. Primário: consulta via Edge API que lê do Supabase
        try {
          const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}?t=${Date.now()}`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(45000),
          });
          if (res.ok) {
            const json = await res.json();
            if (json?.order) data = json.order;
          } else if (res.status === 404) {
            naoExiste = true;
          }
        } catch (apiErr) {
          console.warn('[entrega] Falha ao buscar o pedido:', apiErr?.name || apiErr?.message);
        }

        if (!cancelled && !data && !naoExiste) {
          if (attempt < MAX_TENTATIVAS) {
            await new Promise((r) => setTimeout(r, 1500 * attempt));
            // `return await` para o finally desta tentativa só rodar depois da próxima.
            if (!cancelled) return await fetchOrder(attempt + 1);
            return;
          }
          setCargaPedido('falhou');
        }

        if (!cancelled && data) {
          if (data.parentOrderId && !data.relatedOrder) {
            try {
              const pRes = await fetch(`/api/orders/${encodeURIComponent(data.parentOrderId)}?t=${Date.now()}`, { cache: 'no-store' });
              if (pRes.ok) {
                const pJson = await pRes.json();
                if (pJson?.order) data.relatedOrder = pJson.order;
              }
            } catch (pErr) {
              console.warn('[entrega] Fallback busca pedido pai:', pErr?.message);
            }
          }
          const childRef = data.secondGenerationOrderId || data.segundaGeracaoOrderId;
          if (childRef && !data.relatedOrder) {
            try {
              const cRes = await fetch(`/api/orders/${encodeURIComponent(childRef)}?t=${Date.now()}`, { cache: 'no-store' });
              if (cRes.ok) {
                const cJson = await cRes.json();
                if (cJson?.order) data.relatedOrder = cJson.order;
              }
            } catch (cErr) {
              console.warn('[entrega] Fallback busca pedido filho:', cErr?.message);
            }
          }

          setOrder(data);

          // Se o pedido ainda consta como pendente no banco, consulta imediatamente a Efí
          if (data && data.paymentStatus !== 'PAGAMENTO_APROVADO' && data.paymentStatus !== 'PAGO') {
            const txid = data.paymentIntentId || data.extras?.paymentIntentId || data.paymentId;
            const paymentIdQuery = txid ? `&paymentId=${encodeURIComponent(txid)}` : '';
            fetch(`/api/payments/status?orderId=${orderId}${paymentIdQuery}`)
              .then(res => res.ok ? res.json() : null)
              .then(statusData => {
                if (statusData && (statusData.status === 'approved' || statusData.status === 'PAGO' || statusData.status === 'PAGAMENTO_APROVADO')) {
                  setIsPaidState(true);
                  setOrder(prev => prev ? { ...prev, paymentStatus: 'PAGAMENTO_APROVADO' } : prev);
                }
              })
              .catch(e => console.warn("Aviso na checagem inicial de pagamento:", e));
          }
        }
      } catch (err) {
        console.error(`Erro ao buscar pedido (tentativa ${attempt}):`, err?.message || err);
        // Retry automático uma vez em caso de timeout ou falha de rede (comum no iOS Safari)
        if (!cancelled && attempt < 2) {
          console.log("Retentando busca do pedido...");
          return await fetchOrder(attempt + 1);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    setCargaPedido('ok');
    setLoading(true);
    fetchOrder();
    // Não desiste mais aos 12 s: só troca a mensagem do carregamento para avisar que está demorando.
    const avisoLento = setTimeout(() => {
      if (!cancelled) setCargaPedido((atual) => (atual === 'ok' ? 'lento' : atual));
    }, 8000);

    return () => { cancelled = true; clearTimeout(avisoLento); };
  }, [orderId, tentarDeNovo]);

  // Polling automático caso o pedido esteja com vídeo sendo processado na VPS (ex: usuário recarregou a página)
  useEffect(() => {
    if (!orderId || order?.videoUrl || order?.videoStatus !== 'GERANDO') return;

    let cancelled = false;
    let attempts = 0;
    const interval = setInterval(async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      attempts += 1;
      if (cancelled) {
        clearInterval(interval);
        return;
      }
      if (attempts >= 120) {
        clearInterval(interval);
        console.warn('[entrega] Polling de vídeo atingiu limite de 12 minutos.');
        return;
      }

      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json().catch(() => ({}));
          const fresh = json?.order;
          if (fresh?.videoUrl) {
            setOrder(prev => prev ? { ...prev, videoUrl: fresh.videoUrl, videoStatus: 'CONCLUIDO', slideshowImages: [] } : fresh);
            setExistingPhotos([]);
            clearInterval(interval);
          } else if (fresh?.videoStatus === 'ERRO') {
            setOrder(prev => prev ? { ...prev, videoStatus: 'ERRO' } : fresh);
            clearInterval(interval);
          }
        }
      } catch (err) {
        console.warn('[entrega] Erro no polling de vídeo gerando:', err?.message);
      }
    }, 6000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [orderId, order?.videoUrl, order?.videoStatus]);


  const [downloadingSlot, setDownloadingSlot] = useState(null); // 'primary' | 'second' | null
  const [iosDownloadModalData, setIosDownloadModalData] = useState({ isOpen: false, downloadUrl: '', filename: '' });


  // Acrescenta ?download=<nome>&orderId=<orderId> à URL do proxy: é o que faz o servidor mandar Content-Disposition,
  // embutir a foto de capa do cliente (ID3v2 APIC), título, artista, direitos autorais no MP3, e
  // o navegador BAIXAR em vez de tocar (ver src/app/api/audio/proxy/route.js).
  //
  // `idDoPedidoDaFaixa`: a página mostra a 1ª e a 2ª canção (bônus) juntas, e cada uma é de um pedido.
  // Sem ele, o MP3 da 1ª canção saía com a capa e o nome da 2ª quando a página era aberta pelo link
  // do pedido bônus (relato do dono 19/12/2026: "Musica_M1_Talita" tocando como "Canção para Tales").
  const withDownloadFlag = (url, filename, idDoPedidoDaFaixa = '') => {
    if (!url) return '';
    const safeName = (filename || 'musica.mp3').replace(/[^\w.\- ]/g, '_');
    const idTags = idDoPedidoDaFaixa || orderId;
    const jaTemPedido = /[?&]orderId=/.test(url);
    const orderParam = idTags && !jaTemPedido ? `&orderId=${encodeURIComponent(idTags)}` : '';
    const base = url.startsWith('/api/') || url.startsWith('blob:')
      ? url
      : `/api/audio/proxy?url=${encodeURIComponent(url)}`;
    return `${base}${base.includes('?') ? '&' : '?'}${orderParam ? `${orderParam.slice(1)}&` : ''}download=${encodeURIComponent(safeName)}`;
  };

  const handleDownload = (url, filename, slot = 'primary', idDoPedidoDaFaixa = '') => {
    if (downloadingSlot) return;
    const downloadUrl = withDownloadFlag(url, filename, idDoPedidoDaFaixa);
    if (!downloadUrl) return;

    setDownloadingSlot(slot);

    // 1. Tratamento específico para navegadores embutidos de aplicativos (WhatsApp, Instagram, etc.):
    // O navegador interno desses apps bloqueia downloads para o sistema de arquivos do celular.
    if (isInAppBrowser()) {
      if (isAndroid()) {
        // No Android: dispara o download diretamente pelo Google Chrome nativo via Intent!
        // O usuário clica em "Continuar" no aviso de segurança do WhatsApp e o Chrome
        // abre o endpoint com Content-Disposition: attachment, salvando o arquivo na hora na pasta Downloads.
        const fullUrl = downloadUrl.startsWith('http')
          ? downloadUrl
          : `${window.location.origin}${downloadUrl}`;
        const cleanHostAndPath = fullUrl.replace(/^https?:\/\//, '');
        const chromeDownloadIntent = `intent://${cleanHostAndPath}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(fullUrl)};end;`;

        window.location.href = chromeDownloadIntent;
        setDownloadingSlot(null);
        return;
      }

      if (isIOS()) {
        // No iPhone: WhatsApp WebView não suporta intents nem download de blobs.
        // Abre o modal orientativo para abrir no Safari ou copiar o link direto.
        setIosDownloadModalData({
          isOpen: true,
          downloadUrl: downloadUrl.startsWith('http') ? downloadUrl : `${window.location.origin}${downloadUrl}`,
          filename: filename || 'musica.mp3',
        });
        setDownloadingSlot(null);
        return;
      }
    }

    // 2. Download síncrono em navegadores padrão (Safari iOS, Chrome Mobile, Samsung Internet, Edge, Desktop):
    // Evita `await fetch() + blob()`, que no celular/4G demora vários segundos e expira a janela de
    // ativação de gesto do usuário (user activation) fazendo o Safari/Chrome bloquear o `link.click()`.
    // Como `/api/audio/proxy` e `/api/image-proxy` são mesma origem e já enviam
    // `Content-Disposition: attachment`, o link direto aciona o gerenciador de downloads nativo na hora.
    try {
      const fullUrl = downloadUrl.startsWith('http') ? downloadUrl : `${window.location.origin}${downloadUrl}`;
      const safeName = (filename || 'musica.mp3').replace(/[^\w.\- ]/g, '_');
      const link = document.createElement('a');
      link.href = fullUrl;
      link.setAttribute('download', safeName);
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.parentNode?.removeChild(link);
    } catch (err) {
      window.location.assign(downloadUrl);
    } finally {
      setTimeout(() => setDownloadingSlot(null), 1500);
    }
  };

  // Liberação automática provisória a partir do comprovante Pix (ver aviso em
  // src/lib/receiptVerification.js). Se a IA não conseguir validar por qualquer motivo, o estado
  // volta a 'idle' e o botão manual de WhatsApp (já renderizado ao lado) continua disponível — nunca
  // trava o cliente sem saída.
  // Carimba a intenção de pagar (ver api/payments/pix-copied) — nunca bloqueia a cópia em si: se a
  // rota falhar, o cliente já copiou o código do mesmo jeito.
  // Só mostra "Copiado!" se copiou de verdade (no navegador do WhatsApp a cópia antiga falhava
  // em silêncio e o cliente colava nada no banco). Se falhar, deixa o código selecionado na caixa.
  const copiarPixMusica = async () => {
    if (!pixInfo?.qrCode) return;
    marcarPixCopiado(orderId);
    const ok = await copiarTexto(pixInfo.qrCode);
    if (ok) {
      setPixCopied(true);
      setTimeout(() => setPixCopied(false), 3000);
    } else {
      selecionarCampo(document.getElementById('pix-copia-cola-musica'));
    }
  };

  const marcarPixCopiado = (targetOrderId) => {
    if (!targetOrderId) return;
    fetch('/api/payments/pix-copied', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: targetOrderId }),
    }).catch((e) => console.warn('[entrega] Falha ao marcar Pix copiado:', e?.message));
  };

  // "Já paguei" — consulta a Efí na hora em vez de esperar o polling/webhook. Mesma rota que o
  // polling automático usa, então toda a validação de segurança continua no servidor (o txid tem
  // que pertencer a este pedido e estar CONCLUIDA na Efí — ver api/payments/status).
  const handleCheckPayment = async () => {
    const txid = pixInfo.paymentId || order?.paymentIntentId;
    if (!orderId || !txid || checandoPagamento) return;

    setChecandoPagamento(true);
    setChecagemMsg('');
    try {
      const res = await fetch(`/api/payments/status?orderId=${orderId}&paymentId=${txid}`);
      const data = await res.json().catch(() => ({}));
      if (data.status === 'approved' || data.status === 'PAGO' || data.status === 'PAGAMENTO_APROVADO') {
        setIsPaidState(true);
        setChecagemMsg('✅ Pagamento confirmado! Liberando tudo...');
      } else {
        setChecagemMsg('Ainda não identificamos esse pagamento. Se você acabou de pagar, aguarde alguns segundos e tente de novo.');
      }
    } catch (e) {
      setChecagemMsg('Não foi possível verificar agora. Tente novamente em instantes.');
    } finally {
      setChecandoPagamento(false);
    }
  };

  // Reconfere sozinho quando o cliente volta para esta aba.
  //
  // É o momento mais provável de existir pagamento novo: quem paga sai daqui para o app do banco
  // e volta. Enquanto esteve fora, o navegador estrangulou o polling desta página (aba em segundo
  // plano), então o retorno é justamente quando ninguém está consultando. Um clique a menos para
  // o cliente, e o caso que mais gerava "paguei e não liberou" (21/09/2026).
  useEffect(() => {
    const txid = pixInfo.paymentId || order?.paymentIntentId;
    if (!orderId || !txid || isPaidState) return;

    const aoVoltar = () => { if (document.visibilityState === 'visible') handleCheckPayment(); };
    document.addEventListener('visibilitychange', aoVoltar);
    window.addEventListener('focus', aoVoltar);
    return () => {
      document.removeEventListener('visibilitychange', aoVoltar);
      window.removeEventListener('focus', aoVoltar);
    };
    // handleCheckPayment é recriada a cada render e já protege contra chamada concorrente com
    // `checandoPagamento`; incluí-la aqui só recriaria os listeners a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, pixInfo.paymentId, order?.paymentIntentId, isPaidState]);

  const handleReceiptUpload = async (file) => {
    if (!file || !orderId) return;
    setReceiptStatus('uploading');
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/payments/verify-receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId,
          sku: pixInfo.sku || 'audio_only',
          imageBase64: base64,
          mimeType: file.type || 'image/jpeg',
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.approved) {
        // Não precisa mexer em mais nada aqui: applyPaymentApproval já gravou o pedido, e o
        // onSnapshot do pedido (useEffect mais acima) atualiza a tela sozinho para o estado "pago".
        return;
      }
      setReceiptStatus('failed');
    } catch (err) {
      console.warn('Erro ao enviar comprovante:', err.message);
      setReceiptStatus('failed');
    }
  };

  const handleCopyLink = (customUrl = null) => {
    if (typeof window !== 'undefined' && orderId) {
      const validUrl = typeof customUrl === 'string' && customUrl.trim() ? customUrl.trim() : null;
      const url = validUrl || sharePageUrl || `${window.location.origin}/h/${orderId}`;
      navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  // `explicitSku` substitui o antigo `customAmount` (achado 04/09/2026: comparar o valor em dinheiro
  // com 16.89 pra "adivinhar" que era o SKU `combo` já era frágil, e quebrava de vez ao adicionar
  // combo_carta/combo_retrospectiva — dois SKUs novos não tinham como cair nesse `if` de valor
  // fixo). Quem chama agora diz o SKU direto; sem ele, cai no comportamento de sempre
  // (promoção de recuperação, ou audio_only).
  // Cartão dentro do site (Stripe); se não abrir, cai no checkout hospedado da Stripe.
  const handlePayWithCard = (origem = 'o1') => {
    if (!orderId) return;
    setCardError('');
    setCartaoSku({ sku: selectedPackage || 'combo', origem });
  };

  // Formulário do cartão no corpo da página, no lugar do botão que o cliente tocou (27/11/2026).
  const cartaoEmbutido = (origem) => (cartaoSku && cartaoSku.origem === origem ? (
    <CartaoStripe
      embutido
      orderId={orderId}
      sku={cartaoSku.sku}
      onPago={() => { setCartaoSku(null); setIsPaidState(true); setOrder((prev) => (prev ? { ...prev, paymentStatus: 'PAGAMENTO_APROVADO' } : prev)); }}
      onFechar={() => setCartaoSku(null)}
      onFalhaAoAbrir={() => { setCartaoSku(null); abrirCheckoutHospedado(); }}
    />
  ) : null);

  const abrirCheckoutHospedado = async () => {
    if (!orderId) return;
    setCardError('');
    setIsPayingCard(true);
    try {
      const sku = selectedPackage || 'combo';
      const cancelUrl = typeof window !== 'undefined'
        ? `${window.location.origin}/entrega?orderId=${encodeURIComponent(orderId)}`
        : undefined;
      const res = await fetch('/api/payments/stripe/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
        orderId,
        sku,
        cancelUrl,
        forceProvider: 'stripe',
        successUrl: typeof window !== 'undefined' ? `${window.location.origin}/entrega?orderId=${encodeURIComponent(orderId)}&session_id={CHECKOUT_SESSION_ID}&paid=stripe` : undefined,
      }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.checkoutUrl) {
        throw new Error(data?.error || 'Não foi possível iniciar o pagamento com cartão.');
      }
      window.location.href = data.checkoutUrl;
    } catch (err) {
      console.error('[entrega] Erro ao pagar com cartão:', err);
      setCardError('Não foi possível abrir o pagamento com cartão agora. Tente de novo ou pague com PIX.');
      setIsPayingCard(false);
    }
  };

  const handleGeneratePix = async (explicitSku = null, isSecondary = false, valorImpacto = null) => {
    if (!order) return;
    if (isSecondary) { setPixError(''); setPendingVideoPix(true); }
    else {
      setPixError('');
      setPixLoading(true);
    }

    // O valor a cobrar é decidido pelo servidor a partir do SKU (ver src/lib/pricing.js e C-05 no
    // AUDIT_REPORT.md) — o cliente só informa QUAL produto está comprando, nunca o preço.
    let sku;
    if (explicitSku) sku = explicitSku;
    else if (isSecondary) sku = 'video_addon';
    else if (promo === '48h') sku = 'recovery_combo_48h';
    else if (promo === '24h') sku = 'recovery_combo_24h';
    else sku = 'audio_only';

    // A retentativa vive em src/lib/pixCheckout.js, compartilhada com o checkout de /criar.
    // `amount` só é lido pelo servidor quando o sku é 'impacto', e mesmo assim validado lá contra
    // o piso e o teto (api/payments/create). Nenhum outro sku aceita valor vindo do cliente.
    const targetOrderId = (isSecondary && activeGenTab === 'second' && secondGenOrder)
      ? (secondGenOrder.id || secondGenOrder.orderNumber || orderId)
      : orderId;

    const resultado = await requestPixCharge(
      { orderId: targetOrderId, sku, isSecondaryPayment: isSecondary, amount: valorImpacto ?? undefined },
      { attempts: MAX_PIX_ATTEMPTS }
    );

    if (resultado.ok) {
      const data = resultado.data;
      if (data?.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      if (isSecondary) {
        const videoPixData = {
          qrCode: data.qrCode || '',
          qrCodeBase64: data.qrCodeBase64 || '',
          paymentId: data.paymentId || '',
          provider: data.provider || '',
          generatedAt: new Date().toISOString(),
        };
        setVideoPixInfo(videoPixData);
        // A cobrança já foi gerada. Não deixar o botão de renovar bloqueado
        // pelos 55min seguintes enquanto aguardamos o pagamento.
        setPendingVideoPix(false);
        if (typeof window !== 'undefined' && orderId) {
          localStorage.setItem(`videoPixInfo_${orderId}`, JSON.stringify(videoPixData));
        }
      } else {
        setPixInfo({
          qrCode: data.qrCode || '',
          qrCodeBase64: data.qrCodeBase64 || '',
          paymentId: data.paymentId || '',
          provider: data.provider || '',
          sku
        });
        setPixLoading(false);
      }
      return;
    }

    // Erro do fluxo principal vira estado na tela, nunca alert: o alert era reaberto a cada
    // retentativa automática (ver o useEffect de geração), empilhando pop-ups por cima da página e
    // deixando o cliente sem nenhum caminho para pagar.
    if (isSecondary) {
      setPixError(resultado.error);
      setPendingVideoPix(false);
    } else {
      setPixError(resultado.error);
      setPixLoading(false);
    }
  };

  // A nova experiência só cria PIX após revisão e confirmação explícita.

  // Polling em tempo real para confirmação de pagamento PIX (Áudio Principal) com fallback Firestore
  useEffect(() => {
    if (!orderId || isPaid) return;

    setPixPollingTimedOut(false);
    let stopped = false;
    let inFlight = false;
    let attempts = 0;

    const pollPix = async () => {
      if (stopped || inFlight || (typeof document !== 'undefined' && document.hidden)) return;
      attempts += 1;
      if (attempts >= PIX_POLLING_MAX_ATTEMPTS) {
        stopped = true;
        clearInterval(interval);
        setPixPollingTimedOut(true);
        return;
      }

      inFlight = true;
      // 1. Tenta via API backend (consulta a Efí)
      try {
        const txid = pixInfo.paymentId || order?.paymentIntentId || order?.extras?.paymentIntentId;
        const paymentIdQuery = txid ? `&paymentId=${encodeURIComponent(txid)}` : '';
        const res = await fetch(`/api/payments/status?orderId=${orderId}${paymentIdQuery}`);
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'approved' || data.status === 'PAGO' || data.status === 'PAGAMENTO_APROVADO') {
            // A gravação em Firestore já aconteceu no servidor, dentro de /api/payments/status
            // (ver src/lib/payments.js:applyPaymentApproval) — o cliente só espelha o estado local
            // (ver C-01/payments.md: paymentStatus nunca pode ser escrito a partir de 'use client').
            stopped = true;
            setIsPaidState(true);
            setOrder(prev => prev ? { ...prev, paymentStatus: 'PAGAMENTO_APROVADO' } : prev);
            clearInterval(interval);
            return;
          }
        }
      } catch (e) {
        console.warn("Erro no fetch do status do PIX:", e);
      } finally {
        inFlight = false;
      }
    };

    const interval = setInterval(pollPix, 6000);
    const onVisibilityChange = () => {
      if (!document.hidden) pollPix();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      stopped = true;
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [orderId, isPaid, pixInfo.paymentId, order?.paymentIntentId]);

  // Polling em tempo real para confirmação de pagamento do VÍDEO ADDON (R$ 6,90)
  useEffect(() => {
    if (!orderId || !videoPixInfo.paymentId) return;

    setVideoPixPollingTimedOut(false);
    let stopped = false;
    let inFlight = false;
    let attempts = 0;

    const pollVideoPix = async () => {
      if (stopped || inFlight || (typeof document !== 'undefined' && document.hidden)) return;
      attempts += 1;
      if (attempts >= PIX_POLLING_MAX_ATTEMPTS) {
        stopped = true;
        clearInterval(interval);
        setVideoPixPollingTimedOut(true);
        return;
      }

      inFlight = true;
      // Tenta via API backend
      try {
        const res = await fetch(`/api/payments/status?orderId=${orderId}&paymentId=${videoPixInfo.paymentId}`);
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'approved' || data.status === 'PAGO' || data.status === 'PAGAMENTO_APROVADO') {
            stopped = true;
            setHasVideoAccessState(true);
            setPendingVideoPix(false);
            setVideoPixInfo({ qrCode: '', qrCodeBase64: '', paymentId: '' });
            setOrder(prev => prev ? { ...prev, hasVideoAccess: true, videoAddonPaid: true } : prev);
            clearInterval(interval);
            return;
          }
        }
      } catch (e) {
        console.warn("Erro no fetch do status do PIX do vídeo:", e);
      } finally {
        inFlight = false;
      }
    };

    const interval = setInterval(pollVideoPix, 6000);
    const onVisibilityChange = () => {
      if (!document.hidden) pollVideoPix();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      stopped = true;
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [orderId, videoPixInfo.paymentId]);

  useNovaVersaoGravando({ orderId, gravando: Boolean(order?.gerandoNovaVersao), setOrder });

  // Polling leve para atualizações do pedido em tempo real enquanto não estiver aprovado/concluído
  useEffect(() => {
    if (!orderId) return;
    let active = true;

    const checkStatus = async () => {
      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          if (active && json?.order) {
            const data = json.order;
            setOrder(data);
            if (data.paymentStatus === 'PAGAMENTO_APROVADO' || data.paymentStatus === 'PAGO') {
              setIsPaidState(true);
            }
            if (data.hasVideoAccess || data.videoAddonPaid) {
              setHasVideoAccessState(true);
              setPendingVideoPix(false);
              setVideoPixInfo({ qrCode: '', qrCodeBase64: '', paymentId: '' });
            }
          }
        }
      } catch (e) {}
    };

    let ticks = 0;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      ticks += 1;
      if (ticks > 60) {
        clearInterval(interval);
        return;
      }
      // Não duplica polling quando o PIX já está sendo acompanhado por /api/payments/status
      // (mas mantém checkStatus ativo caso o áudio ainda esteja gerando)
      if (order?.audioUrl) {
        if (pixInfo.paymentId && !isPaid) return;
        if (videoPixInfo.paymentId && !hasVideoAccess) return;
      }
      if (!isPaid || !order?.audioUrl) {
        checkStatus();
      }
    }, 12000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [orderId, isPaid, order?.audioUrl, hasVideoAccess, order?.videoUrl, pixInfo.paymentId, videoPixInfo.paymentId]);

  // Prévia de 60 segundos para quem não pagou.
  //
  // Na manhã de 21/09/2026 liberamos a música inteira antes do pagamento, com a tese de que o
  // impacto emocional completo venderia mais. À tarde o dono do estúdio reportou queda forte de
  // conversão e pediu a volta com urgência: ouvir tudo satisfaz o cliente, e satisfeito ele não
  // paga. O corte no meio é o que cria a necessidade.
  //
  // O corte aqui é de produto, não de segurança: o áudio completo continua acessível a quem
  // inspecionar a rede. O que o pagamento protege de verdade é o download em MP3 HD, o vídeo, a
  // carta e a retrospectiva.
  const podeOuvirInteira = isPaid;

  const [showPreviaModal, setShowPreviaModal] = useState(false);
  const previaModalDisparadoRef = useRef(false);

  const triggerPreviaEncerrada = () => {
    if (isPaid || podeOuvirInteira) return;
    if (previaModalDisparadoRef.current) return;
    previaModalDisparadoRef.current = true;
    setShowPreviaModal(true);
  };

  const handleIrParaPix = () => {
    setShowPreviaModal(false);
    const el = document.getElementById('pagamento');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try {
        el.style.transition = 'box-shadow 0.4s ease, border-color 0.4s ease';
        el.style.boxShadow = '0 0 0 4px rgba(124, 58, 237, 0.4), 0 10px 25px -5px rgba(0, 0, 0, 0.1)';
        el.style.borderColor = '#8b5cf6';
        setTimeout(() => {
          el.style.boxShadow = '0 10px 25px -5px rgba(0, 0, 0, 0.05)';
          el.style.borderColor = '#e2e8f0';
        }, 2500);
      } catch (_) {}
    }
  };

  const handleAudioTimeUpdate = (e) => {
    if (podeOuvirInteira) return;
    const audio = e.target;
    if (audio.currentTime >= 60) {
      audio.pause();
      audio.currentTime = 60;
      triggerPreviaEncerrada();
    }
  };

  // Versão que toca na página pública de presente (/homenagem). Quem escolhe é quem montou a
  // homenagem — o homenageado abre o link e já ouve a música certa, sem ter que decidir nada
  // (pedido do dono do estúdio em 25/09/2026). Sem escolha salva, a página mostra as duas, como
  // sempre fez. Mesmo padrão que a Carta já usa desde 04/09.
  const [musicaHomenagem, setMusicaHomenagem] = useState('');
  const [salvandoMusicaHomenagem, setSalvandoMusicaHomenagem] = useState(false);
  const autoSavedDefaultTrackRef = useRef(false);

  // Faixas do pedido em URL crua (sem o envelope do proxy) — é essa forma que /api/homenagem/choose-music
  // valida contra o documento, então o seletor da página de presente precisa mandar exatamente ela.
  const faixasDoPedido = [...new Set(
    [order?.audioUrl, ...(Array.isArray(order?.audioFiles) ? order.audioFiles : [])].filter(Boolean)
  )];

  // Mesma ordem que a página /h/ usa (audioFiles), para o ?v= do link abrir a faixa certa.
  const selectedGiftVersion = giftTrackIndex({ ...order, homenagemMusicaUrl: musicaHomenagem || order?.homenagemMusicaUrl }) + 1;

  // `pedidoAlvo`: a música bônus é outro pedido, dentro de `relatedOrder`. Sem isso, escolher a
  // "Música 4" gravava no principal e o seletor voltava para a 3 (24/12/2026).
  const escolherMusicaHomenagem = async (url, trackIndex = 0, pedidoAlvo = null) => {
    if (pedidoAlvo && order?.relatedOrder?.id === pedidoAlvo && order?.id !== pedidoAlvo) {
      try {
        const res = await fetch('/api/homenagem/choose-music', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: pedidoAlvo, audioUrl: url, trackIndex }),
        });
        if (!res.ok) return false;
        const json = await res.json().catch(() => ({}));
        setOrder((prev) => (prev?.relatedOrder?.id === pedidoAlvo
          ? { ...prev, relatedOrder: { ...prev.relatedOrder, homenagemMusicaUrl: json?.homenagemMusicaUrl || url, homenagemTrackIndex: json?.trackIndex ?? trackIndex } }
          : prev));
        return true;
      } catch (e) {
        console.warn('[entrega] Falha ao salvar a versão da música bônus:', e?.message);
        return false;
      }
    }
    let salvou = false;
    setMusicaHomenagem(url);
    setSalvandoMusicaHomenagem(true);
    try {
      const res = await fetch('/api/homenagem/choose-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order?.id || orderId,
          audioUrl: url,
          trackIndex
        }),
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        const finalUrl = json?.homenagemMusicaUrl || url;
        setMusicaHomenagem(finalUrl);
        setOrder((prev) => (prev ? { ...prev, homenagemMusicaUrl: finalUrl, homenagemTrackIndex: json?.trackIndex ?? trackIndex } : prev));
        salvou = true;
      } else {
        const errJson = await res.json().catch(() => ({}));
        console.warn('[entrega] Falha ao salvar a música da página de presente:', errJson?.error || res.status);
        setMusicaHomenagem(order?.homenagemMusicaUrl || '');
      }
    } catch (e) {
      console.warn('[entrega] Falha ao salvar a música da página de presente:', e?.message);
      setMusicaHomenagem(order?.homenagemMusicaUrl || '');
    }
    setSalvandoMusicaHomenagem(false);
    return salvou;
  };

  const irParaPagamento = () => {
    if (typeof document !== 'undefined') {
      document.getElementById('pagamento')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    if (order?.homenagemMusicaUrl) {
      setMusicaHomenagem(order.homenagemMusicaUrl);
    } else if (order?.id && faixasDoPedido.length > 0 && !musicaHomenagem && !autoSavedDefaultTrackRef.current) {
      autoSavedDefaultTrackRef.current = true;
      const defaultUrl = faixasDoPedido[0];
      setMusicaHomenagem(defaultUrl);
      escolherMusicaHomenagem(defaultUrl, 0);
    }
  }, [order?.homenagemMusicaUrl, order?.id, faixasDoPedido.length]);

  // Precisa ser calculado aqui (antes dos hooks abaixo, que dependem dele) em vez de depois dos
  // early returns de `loading`/`order` — hooks têm que rodar sempre na mesma ordem em todo render.
  const formatAudioUrl = (url, trackId = '') => {
    if (!url) return '';
    if (typeof url === 'string' && (url.startsWith('blob:') || url.startsWith('/api/'))) return url;
    const idParam = trackId ? `&id=${encodeURIComponent(trackId)}` : '';
    // AUDIO_CACHE_VERSION quebra o cache do navegador (incidente 28/08/2026: a CDN de origem
    // devolveu 200 com corpo vazio e o proxy mandava "immutable, 1 ano" — o arquivo VAZIO ficou
    // preso no navegador de quem abriu a página naquela janela, e continuava quebrado mesmo depois
    // da origem voltar). Incrementar esta constante é o único jeito de invalidar remotamente o que
    // já está cacheado no cliente. Ver src/lib/audioCacheVersion.js.
    return `/api/audio/proxy?url=${encodeURIComponent(url)}${idParam}&v=${AUDIO_CACHE_VERSION}`;
  };
  // Extrai trackId das faixas do Suno quando disponível (para fallback de CDN no proxy)
  const primaryTrackId = order?.sunoTracks?.[0]?.trackId || '';
  const secondTrackId = order?.sunoTracks?.[1]?.trackId || '';
  // REVERTIDO em 21/09/2026: o player voltou a receber a URL explícita.
  //
  // A tentativa de "opacar" a URL (mandar só orderId + índice da faixa e deixar o servidor
  // resolver) derrubou a reprodução em produção: os dois players ficaram presos em "Preparando sua
  // prévia..." para clientes que já tinham pago. A resolução no servidor depende de uma leitura do
  // Firestore dentro da rota Edge, e ela não está devolvendo o pedido — enquanto isso o player não
  // recebe áudio nenhum.
  //
  // Esconder a URL era melhoria de segurança marginal (o documento do pedido chega cru ao
  // navegador pelo Firestore de qualquer jeito, então a URL continua ao alcance de quem procura).
  // Não vale trocar reprodução quebrada por isso. Só voltar quando a resolução no servidor
  // estiver provada contra um pedido real.
  const primaryAudioUrl = formatAudioUrl(order?.audioUrl || (order?.audioFiles && order.audioFiles[0]) || '', primaryTrackId);
  const secondAudioUrl = formatAudioUrl(order?.audioFiles && order.audioFiles[1] ? order.audioFiles[1] : '', secondTrackId);

  // Mapeamento e separação de faixas para 1ª e 2ª geração

  const firstGenTracks = firstGenOrder ? [
    formatAudioUrl(firstGenOrder?.audioUrl || (firstGenOrder?.audioFiles && firstGenOrder.audioFiles[0]) || '', firstGenOrder?.sunoTracks?.[0]?.trackId || ''),
    formatAudioUrl(firstGenOrder?.audioFiles && firstGenOrder.audioFiles[1] ? firstGenOrder.audioFiles[1] : '', firstGenOrder?.sunoTracks?.[1]?.trackId || ''),
  ].filter(Boolean) : [];

  const secondGenTracks = secondGenOrder ? [
    formatAudioUrl(secondGenOrder?.audioUrl || (secondGenOrder?.audioFiles && secondGenOrder.audioFiles[0]) || '', secondGenOrder?.sunoTracks?.[0]?.trackId || ''),
    formatAudioUrl(secondGenOrder?.audioFiles && secondGenOrder.audioFiles[1] ? secondGenOrder.audioFiles[1] : '', secondGenOrder?.sunoTracks?.[1]?.trackId || ''),
  ].filter(Boolean) : [];

  const activeTracks = (activeGenTab === 'second' && secondGenTracks?.length)
    ? secondGenTracks
    : (firstGenTracks?.length ? firstGenTracks : [primaryAudioUrl, secondAudioUrl].filter(Boolean));

  // A URL do áudio às vezes fica pronta no pedido antes do arquivo terminar de propagar na CDN da
  // Kie.ai — e nem sempre isso dispara `onError` no <audio> (às vezes ele só fica "pendurado", sem
  // tocar e sem erro nenhum). Por isso a prévia fica escondida atrás de um estado de carregamento
  // até o navegador confirmar de verdade que consegue tocar (`onCanPlay`), com um "cão de guarda"
  // que recarrega proativamente se isso não acontecer a tempo — não só reagindo a erro explícito.
  const AUDIO_READY_TIMEOUT_MS = 6000;
  const AUDIO_MAX_LOAD_ATTEMPTS = 6;
  const [audioReadyState, setAudioReadyState] = useState({ primary: 'loading', second: 'loading' });
  const audioLoadAttemptsRef = useRef({ primary: 0, second: 0 });
  const audioWatchdogRef = useRef({ primary: null, second: null });
  const primaryAudioElRef = useRef(null);
  const secondAudioElRef = useRef(null);

  const audioElRefFor = (slot) => (slot === 'primary' ? primaryAudioElRef : secondAudioElRef);

  const clearAudioWatchdog = (slot) => {
    if (audioWatchdogRef.current[slot]) {
      clearTimeout(audioWatchdogRef.current[slot]);
      audioWatchdogRef.current[slot] = null;
    }
  };

  const armAudioWatchdog = (slot) => {
    clearAudioWatchdog(slot);
    audioWatchdogRef.current[slot] = setTimeout(() => {
      const attempts = audioLoadAttemptsRef.current[slot];
      if (attempts >= AUDIO_MAX_LOAD_ATTEMPTS) {
        setAudioReadyState((prev) => ({ ...prev, [slot]: 'failed' }));
        return;
      }
      audioLoadAttemptsRef.current[slot] = attempts + 1;
      setAudioReadyState((prev) => ({ ...prev, [slot]: 'retrying' }));
      const el = audioElRefFor(slot).current;
      if (el) el.load();
      armAudioWatchdog(slot);
    }, AUDIO_READY_TIMEOUT_MS);
  };

  const handleAudioReady = (slot) => {
    clearAudioWatchdog(slot);
    setAudioReadyState((prev) => ({ ...prev, [slot]: 'ready' }));
  };

  const handleAudioError = (slot) => {
    clearAudioWatchdog(slot);
    const attempts = audioLoadAttemptsRef.current[slot];
    if (attempts >= AUDIO_MAX_LOAD_ATTEMPTS) {
      setAudioReadyState((prev) => ({ ...prev, [slot]: 'failed' }));
      return;
    }
    audioLoadAttemptsRef.current[slot] = attempts + 1;
    setAudioReadyState((prev) => ({ ...prev, [slot]: 'retrying' }));
    setTimeout(() => {
      const el = audioElRefFor(slot).current;
      if (el) el.load();
      armAudioWatchdog(slot);
    }, 2000 * attempts);
  };

  const handleAudioRetryClick = (slot) => {
    audioLoadAttemptsRef.current[slot] = 0;
    setAudioReadyState((prev) => ({ ...prev, [slot]: 'loading' }));
    const el = audioElRefFor(slot).current;
    if (el) el.load();
    armAudioWatchdog(slot);
  };

  // Reinicia o "cão de guarda" sempre que a URL da faixa mudar (nova música carregada no pedido).
  useEffect(() => {
    if (!primaryAudioUrl) return;
    audioLoadAttemptsRef.current.primary = 0;
    setAudioReadyState((prev) => ({ ...prev, primary: 'loading' }));
    armAudioWatchdog('primary');
    return () => clearAudioWatchdog('primary');
  }, [primaryAudioUrl]);

  useEffect(() => {
    if (!secondAudioUrl) return;
    audioLoadAttemptsRef.current.second = 0;
    setAudioReadyState((prev) => ({ ...prev, second: 'loading' }));
    armAudioWatchdog('second');
    return () => clearAudioWatchdog('second');
  }, [secondAudioUrl]);

  // Estado e manipuladores dos novos players customizados de áudio (Imagem 4)
  const [audioProgress, setAudioProgress] = useState({
    primary: { currentTime: 0, duration: 60, isPlaying: false },
    second: { currentTime: 0, duration: 60, isPlaying: false },
  });

  const formatAudioTime = (seconds, capAt60 = false) => {
    if (!seconds || isNaN(seconds)) return '0:00';
    let val = Math.floor(seconds);
    if (capAt60 && val > 60) val = 60;
    const m = Math.floor(val / 60);
    const s = val % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const toggleAudioPlay = (slot) => {
    const currentEl = slot === 'primary' ? primaryAudioElRef.current : secondAudioElRef.current;
    const otherEl = slot === 'primary' ? secondAudioElRef.current : primaryAudioElRef.current;
    const otherSlot = slot === 'primary' ? 'second' : 'primary';

    if (!currentEl) return;

    if (!currentEl.paused) {
      currentEl.pause();
      setAudioProgress((prev) => ({
        ...prev,
        [slot]: { ...prev[slot], isPlaying: false },
      }));
    } else {
      if (otherEl && !otherEl.paused) {
        otherEl.pause();
        setAudioProgress((prev) => ({
          ...prev,
          [otherSlot]: { ...prev[otherSlot], isPlaying: false },
        }));
      }
      currentEl.play().then(() => {
        setAudioProgress((prev) => ({
          ...prev,
          [slot]: { ...prev[slot], isPlaying: true },
        }));
      }).catch((err) => {
        console.warn('Playback error:', err);
      });
    }
  };

  const handleAudioSeek = (slot, value) => {
    const currentEl = slot === 'primary' ? primaryAudioElRef.current : secondAudioElRef.current;
    if (!currentEl) return;
    let newTime = Number(value);
    if (!isPaid && newTime > 60) {
      newTime = 60;
    }
    currentEl.currentTime = newTime;
    setAudioProgress((prev) => ({
      ...prev,
      [slot]: { ...prev[slot], currentTime: newTime },
    }));
  };

  const handleInduzirCriarCarta = () => {
    const card = document.getElementById('card-carta');
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setTimeout(() => {
      const btn = document.getElementById('btn-escrever-carta');
      if (btn && !btn.disabled) {
        btn.click();
      }
    }, 400);
  };

  if (loading) {
    return (
      <div style={{ ...styles.wrapper, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <div style={styles.spinner} />
        <p style={{ marginTop: '20px', color: 'var(--text-secondary)', textAlign: 'center', padding: '0 24px' }}>
          {cargaPedido === 'lento'
            ? 'Estamos buscando sua música, pode levar alguns segundos a mais. Não feche a página. 🎵'
            : 'Carregando sua página de entrega...'}
        </p>
      </div>
    );
  }

  if (!order && cargaPedido === 'falhou') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '70vh', gap: '14px', textAlign: 'center', padding: '24px 20px', maxWidth: '460px', margin: '0 auto' }}>
        <h1 style={{ fontFamily: 'var(--font-family-title)', fontSize: '1.5rem', margin: 0, color: 'var(--text-primary)' }}>Seu pedido está guardado ✅</h1>
        <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          Nosso sistema demorou para responder agora. Toque abaixo para carregar de novo.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => setTentarDeNovo((n) => n + 1)} style={{ minHeight: '48px', padding: '0 26px' }}>
          Carregar minha música
        </button>
      </div>
    );
  }

  if (!order) {
    return <PedidoNaoEncontrado />;
  }

  // Safe client-side URLs
  const sharePagePath = `/h/${orderId}?v=${selectedGiftVersion}`;
  const sharePageUrl = mounted && typeof window !== 'undefined' ? `${window.location.origin}${sharePagePath}` : '';
  const qrCodeUrl = sharePageUrl ? `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(sharePageUrl)}` : '';
  const whatsappShareText = `Preparei uma homenagem muito especial para você! ❤️ Ouça aqui: ${sharePageUrl || `https://nsmusic.com.br${sharePagePath}`}`;
  const whatsappShareUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(whatsappShareText)}`;

  const cartaPageUrl = mounted && typeof window !== 'undefined' ? `${window.location.origin}/c/${orderId}` : '';
  const cartaShareText = `Escrevi uma carta linda para você! 💌✨ Veja aqui: ${cartaPageUrl || `https://nsmusic.com.br/c/${orderId}`}`;
  const cartaWhatsappShareUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(cartaShareText)}`;

  const retrospectivaPageUrl = mounted && typeof window !== 'undefined' ? `${window.location.origin}/r/${orderId}` : '';
  const retrospectivaShareText = `Preparei uma retrospectiva linda para você! 📖✨ Veja aqui: ${retrospectivaPageUrl || `https://nsmusic.com.br/r/${orderId}`}`;
  const retrospectivaWhatsappShareUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(retrospectivaShareText)}`;

  // Default beautiful dynamic cover
  const coverUrl = order?.coverUrl || 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?q=80&w=600&auto=format&fit=crop';

  // A página carrega o pedido da URL e, quando existe, o pedido "irmão" (música principal ↔ música
  // bônus) dentro de `relatedOrder`. Cada um tem o seu vídeo: a alteração precisa cair no pedido
  // certo, e não sempre no da URL (achado 16/11/2026: o vídeo da bônus substituía o da principal).
  const atualizarPedidoNaTela = (idAlvo, patch) => setOrder(prev => aplicarPatchNoPedido(prev, idAlvo, patch));

  const handleCreateVideo = async () => {
      const targetOrderId = activeOrder?.id || activeOrderId || orderId;
      const targetHasVideoAccess = Boolean(
        activeOrder?.hasVideoAccess ||
        activeOrder?.videoAddonPaid ||
        activeOrder?.videoUrl ||
        (activeGenTab === 'first' && hasVideoAccess)
      );
      const totalCount = existingPhotos.length + newPhotoFiles.length;
      if (!targetOrderId || totalCount < 1 || totalCount > 20 || isUploadingPhotos || !targetHasVideoAccess) return;

      // Destrava o áudio AQUI, síncrono e antes de qualquer await: o
      // upload das fotos leva minutos e, quando a renderização enfim
      // começa, o navegador já não autoriza iniciar áudio — era essa a
      // causa dos vídeos entregues mudos (ver src/lib/audioContext.js).
      primeAudioContext();

      setIsUploadingPhotos(true);
      setPhotoError('');
      try {
        const finalUrls = [...existingPhotos];

        // Três fotos por vez: reduz o tempo de envio no 4G sem sobrecarregar
        // memória/CPU do celular. O resultado preserva a ordem escolhida.
        if (newPhotoFiles.length > 0) {
          const totalNovas = newPhotoFiles.length;
          let concluido = 0;
          setUploadProgressMsg(`Preparando ${totalNovas} fotos para o vídeo...`);
          const urlsEnviadas = await mapWithConcurrency(newPhotoFiles, 3, async (file, i) => {
            // O compressor nunca descarta a foto: em erro mantém o original.
            const arquivo = await compressImage(file);
            const uploadData = new FormData();
            uploadData.append('file', arquivo, `photo_${i}.jpg`);
            const uploadRes = await fetch(`/api/media/upload?folder=slideshow&orderId=${encodeURIComponent(targetOrderId)}`, {
              method: 'POST',
              body: uploadData
            });
            if (!uploadRes.ok) {
              throw new Error(`Falha no upload da foto ${i + 1}`);
            }
            const resJson = await uploadRes.json();
            if (!resJson?.url) {
              throw new Error(`URL da foto ${i + 1} não retornada`);
            }
            concluido += 1;
            setUploadProgressMsg(`Fotos enviadas: ${concluido} de ${totalNovas}`);
            return resJson.url;
          });
          finalUrls.push(...urlsEnviadas);
          setExistingPhotos(finalUrls);
          setNewPhotoFiles([]);
        }

        // Salva lista final no Supabase
        await fetch('/api/orders/client-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: targetOrderId, slideshowImages: finalUrls, videoStatus: 'GERANDO' })
        }).catch(e => console.warn(e));

        setUploadProgressMsg('Iniciando geração do vídeo slideshow MP4 HD... 10%');

        let generatedVideoUrl = null;

        // O vídeo de fotos (com a letra sincronizada) é feito na VPS de vídeo quando ela está
        // ligada (VIDEO_RENDER_ON_VPS=true no Cloudflare). Desligada, a rota responde
        // vpsEnabled: false e o vídeo é gerado no aparelho do cliente, como antes — atenção: o MP4
        // do navegador sai fragmentado e o WhatsApp pode mostrar só ~6 s (ver PR #70).
        setUploadProgressMsg('Enviando para o nosso estúdio de vídeo... 15%');
        const vpsRes = await fetch('/api/video/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: targetOrderId,
            imageUrls: finalUrls,
            selectedVideoTrack,
          }),
        });
        const vpsData = await vpsRes.json().catch(() => ({}));
        if (vpsRes.ok && vpsData?.vpsEnabled === false) {
          const targetAudioUrl = selectedVideoTrack === 'v2' && activeTracks[1] ? activeTracks[1] : activeTracks[0];
          setUploadProgressMsg('Gerando vídeo slideshow MP4 HD no aparelho... 10%');
          const { createSlideshowVideo } = await import('@/lib/videoGenerator');
          generatedVideoUrl = await createSlideshowVideo(
            targetOrderId,
            finalUrls,
            targetAudioUrl,
            activeOrder || order,
            (percent) => setUploadProgressMsg(`Renderizando vídeo MP4 HD... ${percent}%`)
          );
        } else {
        if (!vpsRes.ok || !vpsData?.vpsEnabled) {
          throw new Error(vpsData?.error || 'Não conseguimos iniciar a criação do vídeo agora. Tente novamente em alguns minutos.');
        }

        setUploadProgressMsg('Montando seu vídeo... 25%');

        // Acompanha a VPS por até 10 minutos. Se passar disso, o vídeo continua sendo feito lá:
        // a tela fica em "GERANDO" e o polling da página pega o resultado quando terminar.
        const startTime = Date.now();
        while (Date.now() - startTime < 10 * 60 * 1000) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const checkRes = await fetch(`/api/orders/${encodeURIComponent(targetOrderId)}?t=${Date.now()}`, { cache: 'no-store' }).catch(() => null);
          if (!checkRes?.ok) continue;
          const checkData = await checkRes.json().catch(() => ({}));
          const updatedOrder = checkData?.order || checkData;
          const progress = updatedOrder?.videoProgress || updatedOrder?.video_progress || 35;
          setUploadProgressMsg(`Montando seu vídeo... ${Math.min(95, progress)}%`);

          const vStatus = updatedOrder?.videoStatus || updatedOrder?.video_status;
          const vUrl = updatedOrder?.videoUrl || updatedOrder?.video_url;
          if (vStatus === 'CONCLUIDO' && vUrl) {
            generatedVideoUrl = vUrl;
            break;
          }
          if (vStatus === 'ERRO') {
            throw new Error(updatedOrder?.videoError || updatedOrder?.video_error || 'Falha ao criar o vídeo. Tente novamente.');
          }
        }

        if (!generatedVideoUrl) {
          // Ainda processando na VPS: não apaga as fotos e não reseta o status.
          atualizarPedidoNaTela(targetOrderId, { videoStatus: 'GERANDO' });
          setUploadProgressMsg('Seu vídeo ainda está sendo criado. Pode fechar a página e voltar daqui a pouco.');
          return;
        }
        }

        atualizarPedidoNaTela(targetOrderId, { videoUrl: generatedVideoUrl, videoStatus: 'CONCLUIDO', slideshowImages: [] });
        setExistingPhotos([]);

        // Com o vídeo já gerado e salvo, as fotos originais não servem mais
        // pra nada — apaga do R2 pra não acumular espaço.
        try {
          await Promise.all(
            finalUrls.map((url) => fetch('/api/media/upload', {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url })
            }).catch((e) => {
              console.warn('Falha ao apagar foto do slideshow:', e?.message);
            }))
          );
          await fetch('/api/orders/client-update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: targetOrderId, slideshowImages: [] })
          }).catch(e => console.warn(e));
        } catch (cleanupErr) {
          console.warn('Falha ao limpar fotos do slideshow:', cleanupErr?.message);
        }

        setUploadProgressMsg('Seu vídeo está pronto.');
      } catch (err) {
        console.error("Erro no envio/geração do vídeo:", err);
        setPhotoError(err.message || "Erro ao gerar vídeo. Tente novamente.");
        atualizarPedidoNaTela(targetOrderId, { videoStatus: null });
        fetch('/api/orders/client-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: targetOrderId, videoStatus: null })
        }).catch(() => {});
      } finally {
        setIsUploadingPhotos(false);
      }
  };

  const handleResetVideoStatus = async () => {
    const targetOrderId = activeOrder?.id || activeOrderId || orderId;
    if (!targetOrderId) return;
    try {
      setIsUploadingPhotos(false);
      setUploadProgressMsg('');
      setPhotoError('');
      atualizarPedidoNaTela(targetOrderId, { videoStatus: null });
      await fetch('/api/orders/client-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: targetOrderId, videoStatus: null })
      });
    } catch (e) {
      console.warn('Erro ao resetar status do vídeo:', e);
    }
  };

  const handleDownloadVideo = () => {
      const currentVideoUrl = activeOrder ? activeOrder.videoUrl : order?.videoUrl;
      if (!currentVideoUrl) return;
      // A extensão precisa bater com o container real do arquivo (mp4 ou
      // webm, conforme o que o navegador conseguiu gravar — ver
      // src/lib/videoGenerator.js) para o WhatsApp reconhecer o arquivo
      // baixado. O fetch passa pelo /api/image-proxy (mesma origem) porque
      // buscar a URL do Firebase Storage direto costuma esbarrar em CORS,
      // o que fazia handleDownload cair no fallback de abrir em nova aba
      // em vez de baixar.
      const videoExt = currentVideoUrl.split('?')[0].split('.').pop().toLowerCase();
      const ext = videoExt === 'webm' ? 'webm' : 'mp4';
      const nomeArquivo = `Homenagem_${(activeOrder?.honoreeName || order?.honoreeName || 'Video').replace(/[^\w]/g, '_')}.${ext}`;
      const proxiedUrl = `/api/image-proxy?url=${encodeURIComponent(currentVideoUrl)}`;

      // O proxy roda no Edge e não aguenta arquivo muito grande (achado
      // 03/09/2026: um vídeo de 136 MB estourava o limite de memória do
      // Worker, a rota devolvia JSON de erro e o navegador salvava esse
      // JSON — o cliente recebia um ".json" em vez do vídeo). Conferir
      // ANTES com HEAD: se o proxy não conseguir servir, manda o link
      // direto do Storage, que ao menos abre o vídeo pra salvar na mão.
      (async () => {
        let proxyOk = false;
        try {
          const teste = await fetch(proxiedUrl, { method: 'HEAD' });
          proxyOk = teste.ok && !(teste.headers.get('content-type') || '').includes('application/json');
        } catch (e) {
          proxyOk = false;
        }

        if (proxyOk) {
          handleDownload(proxiedUrl, nomeArquivo);
        } else {
          console.warn('[entrega] Proxy não conseguiu servir o vídeo; abrindo o arquivo direto.');
          window.open(currentVideoUrl, '_blank', 'noopener');
        }
      })();
  };

  const handleAddVideoPhotos = async event => {
    const incoming = Array.from(event.target.files || []);
    event.target.value = '';
    const targetOrderId = activeOrder?.id || activeOrderId || order?.id || orderId;
    if (isUploadingPhotos || !incoming.length) return;
    if (!targetOrderId) {
      setPhotoError('Não conseguimos identificar o seu pedido. Recarregue a página e tente de novo.');
      return;
    }

    const maxPhotos = 20;
    const currentCount = existingPhotos.length;
    const availableSlots = Math.max(0, maxPhotos - currentCount);

    if (availableSlots <= 0) {
      setPhotoError('Você já atingiu o limite máximo de 20 fotos.');
      return;
    }

    let toAdd = incoming;
    if (incoming.length > availableSlots) {
      toAdd = incoming.slice(0, availableSlots);
      // Deixa claro de onde vem a conta: fotos que já estavam no vídeo + as novas = 20.
      setPhotoError(currentCount > 0
        ? `O vídeo aceita até 20 fotos. Você já tinha ${currentCount} ${currentCount === 1 ? 'foto' : 'fotos'}, então entraram só ${toAdd.length} das ${incoming.length} que você escolheu. Para trocar alguma, toque no X da foto e adicione outra.`
        : `O vídeo aceita até 20 fotos. Das ${incoming.length} que você escolheu, entraram as primeiras 20.`);
    } else {
      setPhotoError('');
    }

    if (toAdd.length === 0) return;

    setIsUploadingPhotos(true);
    setUploadProgressMsg(`Preparando ${toAdd.length} foto(s)...`);
    setEnvioFotos({ feitas: 0, total: toAdd.length });

    // Cada foto é gravada no pedido assim que sobe: se a conexão cair ou o navegador do WhatsApp
    // recarregar a página no meio, o que já foi enviado não se perde. Na TELA, as fotos só aparecem
    // todas juntas no final, para a grade não piscar a cada envio.
    let atuais = [...existingPhotos];
    const salvarNoPedido = () => fetch('/api/orders/client-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: targetOrderId, slideshowImages: atuais })
    }).catch(e => console.warn('[Video] Falha ao sincronizar fotos no banco:', e?.message));

    try {
      const { urls, falhas } = await enviarFotosEmSerie(
        toAdd,
        (file, i) => enviarUmaFoto(file, { orderId: targetOrderId, indice: i }),
        {
          aoProgresso: (n, total) => {
            setUploadProgressMsg(`Enviando foto ${n} de ${total}...`);
            setEnvioFotos({ feitas: Math.max(0, n - 1), total });
          },
          aoSucesso: async (url) => {
            atuais = [...atuais, url];
            setEnvioFotos((e) => (e ? { ...e, feitas: Math.min(e.total, atuais.length - currentCount) } : e));
            await salvarNoPedido();
          },
        },
      );
      setNewPhotoFiles([]);
      if (falhas.length > 0) {
        setPhotoError(urls.length > 0
          ? `${urls.length} foto(s) enviada(s), mas ${falhas.length} não subiram: ${falhas[0].motivo} Toque em "Adicionar mais fotos" para tentar essas de novo.`
          : `Não foi possível enviar as fotos: ${falhas[0].motivo} Confira a internet e tente de novo. Se continuar, abra esta página no Chrome ou no Safari.`);
      }
    } catch (err) {
      console.error('[Video] Erro no envio de fotos:', err?.message);
      setPhotoError('Erro ao enviar fotos. Tente novamente.');
    } finally {
      setExistingPhotos(atuais);
      setEnvioFotos(null);
      setIsUploadingPhotos(false);
      setUploadProgressMsg('');
    }
  };

  const handleRemoveVideoPhoto = async index => {
    if (isUploadingPhotos) return;
    const previous = existingPhotos;
    const updated = previous.filter((_, i) => i !== index);
    setExistingPhotos(updated); setPhotoError('');
    try {
      const targetOrderId = activeOrder?.id || activeOrderId || order?.id || orderId;
      const response = await fetch('/api/orders/client-update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: targetOrderId, slideshowImages: updated }) });
      if (!response.ok) throw new Error('Não foi possível salvar a remoção. Tente novamente.');
    } catch (error) { setExistingPhotos(previous); setPhotoError(error.message || 'Não foi possível remover a foto.'); }
  };

  // Troca a posição de uma foto no vídeo. A ordem de `slideshowImages` é a ordem em que a VPS monta
  // o slideshow, então cada troca é gravada no pedido na hora — se o cliente fechar a página, a ordem
  // escolhida continua valendo. O contador evita que uma resposta antiga desfaça uma troca mais nova.
  const handleMoveVideoPhoto = async (from, to) => {
    if (isUploadingPhotos) return;
    const previous = existingPhotos;
    if (from === to || from < 0 || to < 0 || from >= previous.length || to >= previous.length) return;
    const updated = [...previous];
    const [foto] = updated.splice(from, 1);
    updated.splice(to, 0, foto);
    setExistingPhotos(updated); setPhotoError('');
    const seq = ++ordemFotosSeq.current;
    try {
      const targetOrderId = activeOrder?.id || activeOrderId || order?.id || orderId;
      const response = await fetch('/api/orders/client-update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: targetOrderId, slideshowImages: updated }) });
      if (!response.ok) throw new Error('Não foi possível salvar a nova ordem. Tente novamente.');
    } catch (error) {
      if (seq === ordemFotosSeq.current) { setExistingPhotos(previous); setPhotoError(error.message || 'Não foi possível mudar a ordem das fotos.'); }
    }
  };

  if (isPaid && ['video', 'carta', 'retrospectiva', 'playback', 'karaoke', 'voz'].includes(abaProduto)) {
    return (
      <>
        <InAppBrowserBanner />
        <ProductWorkspace
          product={abaProduto}
          honoree={activeOrder?.honoreeName}
          onProduct={setAbaProduto}
          honoreeSelector={hasSecondGen ? (
            <div
              style={{
                display: 'flex',
                gap: '8px',
                justifyContent: 'center',
                alignItems: 'center',
                padding: '4px',
                background: '#f1f5f9',
                borderRadius: '999px',
                width: 'fit-content',
                margin: '0 auto 20px',
              }}
            >
              <button
                type="button"
                onClick={() => setSelectedGenTab('first')}
                style={{
                  padding: '6px 16px',
                  borderRadius: '999px',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  border: 'none',
                  background: activeGenTab !== 'second' ? '#ffffff' : 'transparent',
                  color: activeGenTab !== 'second' ? '#047857' : '#64748b',
                  boxShadow: activeGenTab !== 'second' ? '0 1px 4px rgba(0,0,0,0.1)' : 'none',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                🎵 Para {firstGenOrder?.honoreeName || '1ª Canção'}
              </button>
              <button
                type="button"
                onClick={() => setSelectedGenTab('second')}
                style={{
                  padding: '6px 16px',
                  borderRadius: '999px',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  border: 'none',
                  background: activeGenTab === 'second' ? '#ffffff' : 'transparent',
                  color: activeGenTab === 'second' ? '#6d28d9' : '#64748b',
                  boxShadow: activeGenTab === 'second' ? '0 1px 4px rgba(0,0,0,0.1)' : 'none',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                ✨ Para {secondGenOrder?.honoreeName || '2ª Canção'}
              </button>
            </div>
          ) : null}
        >
          {abaProduto === 'video' && <VideoEditor
            order={activeOrder}
            orderId={activeOrderId}
            access={Boolean(
              activeOrder?.hasVideoAccess ||
              activeOrder?.videoAddonPaid ||
              activeOrder?.videoUrl ||
              (activeGenTab === 'first' && hasVideoAccess)
            )}
            existingPhotos={existingPhotos}
            files={newPhotoFiles}
            busy={isUploadingPhotos}
            photoUpload={envioFotos}
            progress={uploadProgressMsg}
            error={photoError}
            onAddPhotos={handleAddVideoPhotos}
            onRemovePhoto={handleRemoveVideoPhoto}
            onMovePhoto={handleMoveVideoPhoto}
            onRemoveFile={index => setNewPhotoFiles(items => items.filter((_, i) => i !== index))}
            tracks={activeTracks}
            selectedTrack={selectedVideoTrack}
            onTrack={setSelectedVideoTrack}
            onGenerate={handleCreateVideo}
            onDownload={handleDownloadVideo}
            pix={videoPixInfo}
            pendingPix={pendingVideoPix}
            pixError={pixError}
            timedOut={videoPixPollingTimedOut}
            onBuy={() => { setSelectedPackage('video_addon'); handleGeneratePix('video_addon', true); }}
            onResetVideo={handleResetVideoStatus}
          />}
          {abaProduto === 'carta' && <CartaAddonCard
            orderId={activeOrderId}
            order={activeOrder}
            onUnlocked={() => setCartaLiberadaLocal(true)}
            onCartaCriada={texto => setOrder(previous => {
              if (!previous) return previous;
              if (activeGenTab === 'second' && !isSecondGen) {
                return {
                  ...previous,
                  relatedOrder: previous.relatedOrder ? { ...previous.relatedOrder, cartaTexto: texto, cartaStatus: 'READY' } : previous.relatedOrder
                };
              }
              return { ...previous, cartaTexto: texto, cartaStatus: 'READY' };
            })}
          />}
          {abaProduto === 'retrospectiva' && <RetrospectivaAddonCard orderId={activeOrderId} order={activeOrder} onUnlocked={() => setRetrospectivaLiberadaLocal(true)} />}
          {abaProduto === 'playback' && <div id="card-playback"><PlaybackAddonCard orderId={activeOrderId} order={activeOrder} /></div>}
          {abaProduto === 'karaoke' && <KaraokeAddonCard orderId={activeOrderId} order={activeOrder} />}
          {abaProduto === 'voz' && <VozClienteAddonCard key={activeOrderId} orderId={activeOrderId} order={activeOrder} />}
        </ProductWorkspace>
      <CoverCropperModal
        isOpen={cropperModalOpen}
        imageSrc={cropperImageSrc}
        onClose={() => setCropperModalOpen(false)}
        onSave={handleSaveCroppedCover}
        isSaving={isUploadingCover}
      />
      <IosInAppDownloadModal
        isOpen={iosDownloadModalData.isOpen}
        onClose={() => setIosDownloadModalData({ isOpen: false, downloadUrl: '', filename: '' })}
        downloadUrl={iosDownloadModalData.downloadUrl}
        filename={iosDownloadModalData.filename}
      />


      </>
    );
  }

  if (!isPaid || abaProduto === 'musica') {
    return (
      <>
        <InAppBrowserBanner />
        <DeliveryExperience
          order={order}
          orderId={orderId}
          paid={isPaid}
          tracks={[primaryAudioUrl, secondAudioUrl]}
          firstGenOrder={firstGenOrder}
          firstGenTracks={firstGenTracks}
          secondGenOrder={secondGenOrder}
          secondGenTracks={secondGenTracks}
          activeGenTab={activeGenTab}
          onSelectGenTab={setSelectedGenTab}
          promo={promo}
          onDownload={handleDownload}
          downloadingSlot={downloadingSlot}
          onCoverChange={handleCoverSelect}
          onReframeCover={handleOpenCropperWithCurrent}
          uploadingCover={isUploadingCover}
          coverError={coverUploadError}
          onChooseGiftTrack={escolherMusicaHomenagem}
          onProduct={setAbaProduto}
          onCharge={setPixInfo}
          receiptStatus={receiptStatus}
          onReceipt={handleReceiptUpload}
          onApproved={refreshDelivery}
          supportUrl={linkWhatsapp(whatsappSuporte, `Olá! Preciso de ajuda com o pedido ${activeOrder?.orderNumber || activeOrderId || orderId}.`)}
        />
        <ReceberPeloWhatsapp orderId={orderId} temMusica={Boolean(order?.audioUrl || order?.audioFiles?.length)} />
        <OfertaLivroInfantil order={order} orderId={orderId} pago={isPaid} />
        <CoverCropperModal
          isOpen={cropperModalOpen}
          imageSrc={cropperImageSrc}
          onClose={() => setCropperModalOpen(false)}
          onSave={handleSaveCroppedCover}
          isSaving={isUploadingCover}
        />
      <IosInAppDownloadModal
        isOpen={iosDownloadModalData.isOpen}
        onClose={() => setIosDownloadModalData({ isOpen: false, downloadUrl: '', filename: '' })}
        downloadUrl={iosDownloadModalData.downloadUrl}
        filename={iosDownloadModalData.filename}
      />

      </>
    );
  }

  return (
    <div className={`nx-legacy-${abaProduto}`} style={isPaid ? { ...styles.wrapper, backgroundColor: '#07030d' } : styles.wrapper}>
      <InAppBrowserBanner />
      <IosInAppDownloadModal
        isOpen={iosDownloadModalData.isOpen}
        onClose={() => setIosDownloadModalData({ isOpen: false, downloadUrl: '', filename: '' })}
        downloadUrl={iosDownloadModalData.downloadUrl}
        filename={iosDownloadModalData.filename}
      />

      {/* Header */}
      <header
        style={{
          ...styles.header,
          ...(isPaid ? {
            backgroundColor: 'rgba(12, 6, 22, 0.96)',
            borderBottom: '1px solid rgba(236, 72, 153, 0.25)',
          } : {})
        }}
        className={`glass-panel ${isPaid ? 'entrega-header-dark' : ''}`}
      >
        <div className="entrega-header-container">
          <div className="entrega-header-nav">
            <Link href="/" className="entrega-brand" aria-label="NS Music - página inicial">
              <Image src="/logo.png" alt="NS Music" width={48} height={48} className="entrega-brand-logo" priority />
            </Link>
            {isPaid && (
              <Link
                href={hasFreeSecondGen ? `/criar?novo=1&origem=segunda_geracao&orderRef=${encodeURIComponent(orderId || order?.id || '')}` : '/criar'}
                className="btn btn-primary entrega-header-action"
                style={{
                  padding: '6px 12px',
                  fontSize: '0.8rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  textDecoration: 'none',
                  minHeight: '36px',
                  ...(hasFreeSecondGen ? { background: '#059669', borderColor: '#059669', color: '#ffffff' } : {})
                }}
              >
                <Sparkles size={14} color={hasFreeSecondGen ? '#ffffff' : '#f472b6'} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
                <span>{hasFreeSecondGen ? 'Criar +2 Músicas Grátis' : 'Nova Música'}</span>
              </Link>
            )}
          </div>
          <div className="entrega-header-meta">
            <span
              className="entrega-status-badge"
              style={{
                color: isPaid ? 'var(--success)' : '#916d26',
                borderColor: isPaid ? 'rgba(16, 185, 129, 0.2)' : '#f0e1c2',
                backgroundColor: isPaid ? 'rgba(16, 185, 129, 0.05)' : '#fff5df',
                fontWeight: '700',
                borderRadius: '999px',
                padding: '5px 14px',
                fontSize: '0.82rem',
              }}
            >
              {isPaid ? 'Entrega liberada' : 'Prévia disponível'}
            </span>
            {!isPaid && (
              <Link href="/conta" className="btn btn-primary entrega-account-link">
                Minha conta
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="entrega-main">
        <div className="entrega-container">

          {!isPaid && (
            <section className="entrega-preview-intro" aria-labelledby="entrega-preview-title">
              <span>SUA HISTÓRIA JÁ VIROU MÚSICA</span>
              <h1 id="entrega-preview-title">Ouça o começo de um presente inesquecível.</h1>
              <p>
                Esta é uma prévia gratuita de 60 segundos para {order?.honoreeName || 'a pessoa homenageada'}.
                Gostou? Escolha como quer emocionar.
              </p>
            </section>
          )}

          {/* Abas dos produtos — no topo da área de conteúdo (após confirmação do pagamento) */}
          {isPaid && (
            <div className="entrega-tabs" role="tablist">
              {[
                { id: 'musica', label: 'Música' },
                { id: 'video', label: 'Vídeo' },
                { id: 'playback', label: 'Playback' },
                { id: 'voz', label: 'Minha Voz', hasBadge: true },
                { id: 'karaoke', label: 'Karaokê', hasBadge: true },
                { id: 'retrospectiva', label: 'Retrospectiva', hasBadge: true },
                { id: 'carta', label: 'Carta', hasBadge: true },
              ].map((aba) => (
                <button
                  key={aba.id}
                  type="button"
                  role="tab"
                  aria-selected={abaProduto === aba.id}
                  onClick={() => setAbaProduto(aba.id)}
                  className={`entrega-tab-btn ${abaProduto === aba.id ? 'btn-primary' : 'btn-secondary'}`}
                  style={{
                    boxShadow: abaProduto === aba.id ? '0 2px 8px rgba(79,70,229,0.3)' : 'none',
                    border: 'none',
                  }}
                >
                  {aba.label}
                  {aba.hasBadge && abaProduto !== aba.id && (
                    <span className="entrega-tab-badge" title="Novidade disponível">
                      <span className="entrega-tab-ping" />
                      <span className="entrega-tab-dot" />
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Banner de Destaque para Compartilhar com o Homenageado — adaptado à aba selecionada */}
          {isPaid && abaProduto === 'musica' && (
            <BannerLinkPresente
              tipo="musica"
              honoreeName={order?.honoreeName}
              orderId={orderId}
              linkUrl={sharePageUrl}
              whatsappUrl={whatsappShareUrl}
              viewUrl={sharePagePath}
              onCopy={() => handleCopyLink(sharePageUrl)}
              copied={copied}
            />
          )}

          {isPaid && abaProduto === 'carta' && jaTemCarta && (
            <BannerLinkPresente
              tipo="carta"
              honoreeName={order?.honoreeName}
              orderId={orderId}
              linkUrl={cartaPageUrl}
              whatsappUrl={cartaWhatsappShareUrl}
              viewUrl={`/c/${orderId}`}
              onCopy={() => handleCopyLink(cartaPageUrl)}
              copied={copied}
              pronto={Boolean(order?.cartaTexto)}
              onCriar={handleInduzirCriarCarta}
            />
          )}

          {isPaid && abaProduto === 'retrospectiva' && jaTemRetrospectiva && (
            <BannerLinkPresente
              tipo="retrospectiva"
              honoreeName={order?.honoreeName}
              orderId={orderId}
              linkUrl={retrospectivaPageUrl}
              whatsappUrl={retrospectivaWhatsappShareUrl}
              viewUrl={`/r/${orderId}`}
              onCopy={() => handleCopyLink(retrospectivaPageUrl)}
              copied={copied}
            />
          )}

          {isPaid && ['video', 'playback'].includes(abaProduto) && (
          <div
            style={isPaid ? {
              ...styles.deliveryCard,
              backgroundColor: '#0c0616',
              border: '1px solid rgba(236, 72, 153, 0.22)',
              boxShadow: '0 24px 60px rgba(0,0,0,0.55)',
              position: 'relative',
              overflow: 'hidden',
            } : styles.deliveryCard}
            className="entrega-card glass-card"
          >
            {/* Clima "homenagem" (achado 04/09/2026, pedido pra bater com o visual de /homenagem):
                brilho radial + corações flutuando de fundo, só quando pago — a prévia continua no
                tema claro de sempre, sem mexer no funil de pagamento. */}
            {isPaid && (
              <>
                <div aria-hidden="true" style={{ position: 'absolute', top: '-20%', left: '50%', transform: 'translateX(-50%)', width: '140%', height: '360px', background: 'radial-gradient(circle, rgba(236,72,153,0.16) 0%, rgba(168,85,247,0.1) 50%, transparent 72%)', pointerEvents: 'none' }} />
                {['💗', '✨', '🎵', '💜', '⭐'].map((s, i) => (
                  <span
                    key={i}
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: `${8 + i * 19}%`,
                      left: i % 2 === 0 ? `${4 + i * 3}%` : undefined,
                      right: i % 2 === 1 ? `${4 + i * 2}%` : undefined,
                      fontSize: '1.1rem',
                      opacity: 0.35,
                      pointerEvents: 'none',
                    }}
                  >
                    {s}
                  </span>
                ))}
              </>
            )}

            <div className="entrega-grid" style={isPaid ? { position: 'relative', zIndex: 1 } : undefined}>

              {/* SLOT 1 (Desktop: Col 1 Top / Mobile: Item 1): Capa, Players & WhatsApp */}
              <div className="entrega-grid-col-1-top" style={styles.mediaSide}>
                {isPaid && (
                  <div style={{ textAlign: 'center', padding: '4px 0 2px' }}>
                    <h2 style={{ fontFamily: 'var(--font-family-gala)', fontWeight: '800', fontSize: '1.5rem', color: '#fff', margin: '0 0 4px', lineHeight: 1.25 }}>
                      Uma Homenagem para <span className="hero-sublinhado" style={{ color: '#f472b6' }}>
                        {order?.honoreeName}
                        <svg viewBox="0 0 300 14" preserveAspectRatio="none" aria-hidden="true">
                          <defs>
                            <linearGradient id="tracoEntrega" x1="0" y1="0" x2="1" y2="0">
                              <stop offset="0%" stopColor="#f472b6" />
                              <stop offset="100%" stopColor="#a855f7" />
                            </linearGradient>
                          </defs>
                          <path d="M4 10 C 70 3, 150 2, 296 6" fill="none" stroke="url(#tracoEntrega)" strokeWidth="6" strokeLinecap="round" />
                        </svg>
                      </span>
                    </h2>
                    <p style={{ fontSize: '0.88rem', color: '#cbd5e1', margin: 0 }}>
                      De <strong style={{ color: '#fff' }}>{order?.customerName}</strong> com todo carinho e amor ❤️
                    </p>
                    <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <a
                        href={whatsappShareUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          background: 'rgba(37, 211, 102, 0.15)',
                          border: '1px solid rgba(37, 211, 102, 0.4)',
                          color: '#4ade80',
                          fontSize: '0.78rem',
                          fontWeight: '700',
                          padding: '4px 12px',
                          borderRadius: '999px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          textDecoration: 'none',
                        }}
                      >
                        <Share2 size={14} aria-hidden="true" /> Compartilhar no WhatsApp
                      </a>
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        style={{
                          background: 'rgba(255, 255, 255, 0.08)',
                          border: '1px solid rgba(255, 255, 255, 0.2)',
                          color: copied ? '#6ee7b7' : '#ffffff',
                          fontSize: '0.78rem',
                          fontWeight: '600',
                          padding: '4px 12px',
                          borderRadius: '999px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          cursor: 'pointer',
                        }}
                      >
                        <>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? 'Link copiado!' : 'Copiar link'}</>
                      </button>
                    </div>
                  </div>
                )}
                {/* Hero Card no Topo: Sua música está pronta! (Imagem 5) */}
                {!isPaid && (
                  <div
                    style={{
                      backgroundColor: '#ffffff',
                      borderRadius: '20px',
                      padding: '24px 20px',
                      textAlign: 'center',
                      border: '1px solid #f1f5f9',
                      boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.05)',
                      marginBottom: '16px',
                      width: '100%',
                      boxSizing: 'border-box',
                    }}
                  >
                    <div
                      style={{
                        width: '48px',
                        height: '48px',
                        borderRadius: '50%',
                        backgroundColor: 'rgba(139, 92, 246, 0.1)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto 12px',
                        fontSize: '1.4rem',
                    }}
                  >
                    <Lock size={22} color="#7c3aed" aria-hidden="true" />
                  </div>

                    <h2
                      style={{
                        fontFamily: 'var(--font-family-title, sans-serif)',
                        fontSize: '1.35rem',
                        fontWeight: '800',
                        color: '#1e293b',
                        margin: '0 0 8px',
                        lineHeight: 1.3,
                      }}
                    >
                      Sua música está pronta!
                    </h2>

                    <p
                      style={{
                        fontSize: '0.86rem',
                        color: '#64748b',
                        lineHeight: 1.5,
                        margin: '0 auto 16px',
                        maxWidth: '440px',
                      }}
                    >
                      Você está ouvindo uma prévia de <strong style={{ color: '#1e293b' }}>60</strong> segundos.
                      {' '}Desbloqueie as <strong style={{ color: '#1e293b' }}>2 músicas completas</strong> em MP3 HD
                      {' '}e escolha os <strong style={{ color: '#1e293b' }}>extras</strong> que quiser.
                    </p>

                    <button
                      type="button"
                      onClick={() => {
                        document.getElementById('pagamento')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      style={{
                        width: '100%',
                        padding: '13px 22px',
                        borderRadius: '12px',
                        border: 'none',
                        background: 'linear-gradient(135deg, #8b5cf6 0%, #ec4899 100%)',
                        color: '#ffffff',
                        fontSize: '0.98rem',
                        fontWeight: '700',
                        cursor: 'pointer',
                        boxShadow: '0 4px 14px rgba(139, 92, 246, 0.35)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      Ver opções para liberar ↓
                    </button>
                  </div>
                )}

                {/* Card de Capa com Troca e Overlay (Imagens 4 e 5) */}
                <div style={isPaid ? { ...styles.coverWrapper, boxShadow: '0 16px 40px rgba(236,72,153,0.22)', border: '1.5px solid rgba(255,255,255,0.12)' } : { ...styles.coverWrapper, borderRadius: '18px', overflow: 'hidden' }}>
                  <img
                    src={coverUrl}
                    alt="Capa da música"
                    style={styles.coverImg}
                    onError={(e) => {
                      if (e.currentTarget.src !== '/experiencia/familia.webp') {
                        e.currentTarget.src = '/experiencia/familia.webp';
                      }
                    }}
                  />

                  <input
                    id="cover-file-input"
                    type="file"
                    accept="image/*"
                    onChange={handleCoverSelect}
                    disabled={isUploadingCover}
                    style={{
                      position: 'absolute',
                      width: '1px',
                      height: '1px',
                      padding: 0,
                      margin: '-1px',
                      overflow: 'hidden',
                      clip: 'rect(0, 0, 0, 0)',
                      whiteSpace: 'nowrap',
                      border: 0,
                    }}
                  />
                  {coverUrl && (
                    <button
                      type="button"
                      onClick={handleOpenCropperWithCurrent}
                      title="Reenquadrar foto de capa"
                      style={{
                        position: 'absolute',
                        top: '12px',
                        left: '12px',
                        padding: '7px 14px',
                        fontSize: '0.78rem',
                        fontWeight: '700',
                        borderRadius: '999px',
                        border: 'none',
                        background: 'rgba(15, 23, 42, 0.72)',
                        color: '#fff',
                        cursor: isUploadingCover ? 'default' : 'pointer',
                        backdropFilter: 'blur(6px)',
                        WebkitBackdropFilter: 'blur(6px)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        zIndex: 5,
                      }}
                    >
                      ✂️ Reenquadrar
                    </button>
                  )}
                  <label
                    htmlFor="cover-file-input"
                    title="Trocar foto de capa"
                    style={{
                      position: 'absolute',
                      top: '12px',
                      right: '12px',
                      padding: '7px 14px',
                      fontSize: '0.78rem',
                      fontWeight: '700',
                      borderRadius: '999px',
                      border: 'none',
                      background: 'rgba(15, 23, 42, 0.72)',
                      color: '#fff',
                      cursor: isUploadingCover ? 'default' : 'pointer',
                      opacity: isUploadingCover ? 0.7 : 1,
                      backdropFilter: 'blur(6px)',
                      WebkitBackdropFilter: 'blur(6px)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      zIndex: 5,
                    }}
                  >
                    <><Camera size={14} aria-hidden="true" /> {isUploadingCover ? 'Enviando...' : 'Trocar capa'}</>
                  </label>

                  {!isPaid && (
                    <div
                      style={{
                        position: 'absolute',
                        bottom: 0,
                        left: 0,
                        right: 0,
                        background: 'linear-gradient(to top, rgba(15, 23, 42, 0.92) 0%, rgba(15, 23, 42, 0.45) 60%, transparent 100%)',
                        padding: '24px 16px 16px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                      }}
                    >
                      <h2 style={{ fontFamily: 'var(--font-family-title, sans-serif)', fontSize: '1.35rem', fontWeight: '800', color: '#FFFFFF', margin: 0, lineHeight: 1.25 }}>
                        Melodia para {order?.honoreeName}
                      </h2>
                      <p style={{ fontSize: '0.85rem', color: 'rgba(255, 255, 255, 0.88)', margin: 0 }}>
                        Uma homenagem de {order?.customerName}
                      </p>
                    </div>
                  )}
                </div>
                {coverUploadError && (
                  <p style={{ fontSize: '0.8rem', color: 'var(--error, #ef4444)', textAlign: 'center', margin: '-8px 0 0' }}>{coverUploadError}</p>
                )}

                {/* Audio Player 1 (Prévia Versão 1) - Imagem 4 */}
                {primaryAudioUrl && (
                  <div
                    style={isPaid ? {
                      ...styles.audioPlayerContainer,
                      backgroundColor: 'rgba(255,255,255,0.05)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      backdropFilter: 'blur(6px)',
                    } : {
                      backgroundColor: '#ffffff',
                      borderRadius: '16px',
                      padding: '16px',
                      border: '1.5px solid #ede9fe',
                      boxShadow: '0 4px 14px rgba(139, 92, 246, 0.06)',
                      width: '100%',
                      boxSizing: 'border-box',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                      <h4 style={{ fontSize: '0.96rem', margin: 0, fontWeight: '700', color: isPaid ? '#f1f5f9' : '#7c3aed', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Headphones size={16} aria-hidden="true" /> Prévia (Versão 1)
                      </h4>
                      {isPaid ? (
                        <span style={{ fontSize: '0.7rem', color: '#f472b6', backgroundColor: 'rgba(236,72,153,0.12)', padding: '3px 9px', borderRadius: '10px', border: '1px solid rgba(236,72,153,0.3)', fontWeight: '700' }}>
                          Estúdio NSMusic
                        </span>
                      ) : (
                        <Volume2 size={18} color="#7c3aed" aria-hidden="true" />
                      )}
                    </div>

                    {audioReadyState.primary !== 'ready' && (
                      <div style={{ padding: '16px 0', textAlign: 'center' }}>
                        {audioReadyState.primary === 'failed' ? (
                          <>
                            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '10px' }}>
                              Não conseguimos carregar o áudio agora. Isso costuma resolver em instantes.
                            </p>
                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                              <button type="button" onClick={() => handleAudioRetryClick('primary')} className="btn btn-secondary" style={{ padding: '8px 16px', fontSize: '0.82rem' }}>
                                Tentar novamente
                              </button>
                              <a
                                href={`${linkWhatsapp(whatsappSuporte, `Olá! Não consigo carregar a prévia do pedido #${orderId || ''} (${order?.honoreeName || 'música personalizada'}).`)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="entrega-whatsapp-btn"
                                style={{ padding: '8px 16px', fontSize: '0.82rem' }}
                              >
                                Falar no WhatsApp 📲
                              </a>
                            </div>
                          </>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '10px 0' }}>
                            <div style={styles.spinner} />
                            <span style={{ fontSize: '0.84rem', color: '#64748b' }}>Preparando sua prévia...</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Custom Player Controls (Imagem 4) */}
                    {audioReadyState.primary === 'ready' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '6px' }}>
                        {/* Play/Pause Button */}
                        <button
                          type="button"
                          onClick={() => toggleAudioPlay('primary')}
                          aria-label={audioProgress.primary.isPlaying ? 'Pausar versão 1' : 'Tocar versão 1'}
                          style={{
                            width: '44px',
                            height: '44px',
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)',
                            border: 'none',
                            color: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            boxShadow: '0 3px 10px rgba(124, 58, 237, 0.35)',
                            flexShrink: 0,
                          }}
                        >
                          {audioProgress.primary.isPlaying ? (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                              <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                            </svg>
                          ) : (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: '2px' }}>
                              <path d="M8 5v14l11-7z" />
                            </svg>
                          )}
                        </button>

                        {/* Scrubber & Timestamps */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <input
                            type="range"
                            min="0"
                            max={isPaid ? (audioProgress.primary.duration || 60) : 60}
                            step="0.5"
                            value={Math.min(audioProgress.primary.currentTime, isPaid ? (audioProgress.primary.duration || 60) : 60)}
                            onChange={(e) => handleAudioSeek('primary', e.target.value)}
                            style={{
                              width: '100%',
                              height: '6px',
                              borderRadius: '999px',
                              accentColor: '#7c3aed',
                              cursor: 'pointer',
                              outline: 'none',
                              display: 'block',
                            }}
                          />
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', color: '#64748b', fontWeight: '600', marginTop: '4px' }}>
                            <span>{formatAudioTime(audioProgress.primary.currentTime, !isPaid)}</span>
                            <span>{isPaid ? formatAudioTime(audioProgress.primary.duration) : '0:60'}</span>
                          </div>
                        </div>
                      </div>
                    )}

                    <audio
                      key={primaryAudioUrl}
                      ref={primaryAudioElRef}
                      autoPlay={!isPaid}
                      controlsList={!isPaid ? "nodownload noplaybackrate" : undefined}
                      onContextMenu={(e) => !isPaid && e.preventDefault()}
                      onLoadedMetadata={(e) => {
                        const d = Number(e.currentTarget.duration);
                        if (Number.isFinite(d) && d > 0) {
                          setAudioProgress((prev) => ({
                            ...prev,
                            primary: { ...prev.primary, duration: d },
                          }));
                        }
                      }}
                      onDurationChange={(e) => {
                        const d = Number(e.currentTarget.duration);
                        if (Number.isFinite(d) && d > 0) {
                          setAudioProgress((prev) => ({
                            ...prev,
                            primary: { ...prev.primary, duration: d },
                          }));
                        }
                      }}
                      onTimeUpdate={(e) => {
                        handleAudioTimeUpdate(e);
                        const cur = e.target.currentTime;
                        const dur = Number(e.target.duration);
                        setAudioProgress((prev) => ({
                          ...prev,
                          primary: {
                            currentTime: cur,
                            duration: (Number.isFinite(dur) && dur > 0) ? dur : (prev.primary.duration || 60),
                            isPlaying: !e.target.paused,
                          },
                        }));
                      }}
                      onCanPlay={() => handleAudioReady('primary')}
                      onError={() => handleAudioError('primary')}
                      onPlay={() => {
                        markPreviewListened(orderId);
                        if (primaryAudioElRef.current && primaryAudioElRef.current.currentTime < 55) {
                          previaModalDisparadoRef.current = false;
                        }
                        setAudioProgress((prev) => ({
                          ...prev,
                          primary: { ...prev.primary, isPlaying: true },
                          second: { ...prev.second, isPlaying: false },
                        }));
                        if (secondAudioElRef.current && !secondAudioElRef.current.paused) {
                          secondAudioElRef.current.pause();
                        }
                      }}
                      onPause={() => {
                        setAudioProgress((prev) => ({
                          ...prev,
                          primary: { ...prev.primary, isPlaying: false },
                        }));
                      }}
                      onEnded={() => {
                        setAudioProgress((prev) => ({
                          ...prev,
                          primary: { ...prev.primary, isPlaying: false, currentTime: 0 },
                        }));
                        triggerPreviaEncerrada();
                      }}
                      style={{ display: 'none' }}
                      src={primaryAudioUrl}
                    />

                    {isPaid && (
                      <>
                        {navegadorInApp && (
                          <div style={{ marginTop: '14px', padding: '12px 14px', borderRadius: '10px', background: 'rgba(251, 191, 36, 0.12)', border: '1px solid rgba(251, 191, 36, 0.4)' }}>
                            <p style={{ margin: 0, fontSize: '0.83rem', color: '#fbbf24', fontWeight: '700' }}>
                              ⚠️ Para baixar, abra esta página no navegador
                            </p>
                            <p style={{ margin: '4px 0 10px', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                              Você está dentro do app (WhatsApp/Instagram), e ele não deixa salvar arquivos.
                              Toque nos <strong>três pontinhos</strong> no canto da tela e escolha
                              <strong> &quot;Abrir no navegador&quot;</strong>, ou copie o link abaixo e cole no Chrome/Safari.
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(window.location.href);
                                setLinkPaginaCopiado(true);
                                setTimeout(() => setLinkPaginaCopiado(false), 3000);
                              }}
                              style={{ width: '100%', padding: '10px', borderRadius: '8px', border: 'none', background: '#fbbf24', color: '#0f172a', fontWeight: '800', fontSize: '0.85rem', cursor: 'pointer' }}
                            >
                              {linkPaginaCopiado ? '✅ Link copiado! Cole no navegador' : '🔗 Copiar link desta página'}
                            </button>
                          </div>
                        )}
                        <div style={{ ...styles.downloadGrid, marginTop: '16px' }}>
                          <button
                            type="button"
                            onClick={() => handleDownload(primaryAudioUrl, `Musica_V1_${order?.honoreeName || 'Homenagem'}.mp3`, 'primary')}
                            disabled={downloadingSlot === 'primary'}
                            className="btn btn-primary"
                            style={{ ...styles.downloadBtn, border: 'none', cursor: downloadingSlot === 'primary' ? 'not-allowed' : 'pointer', opacity: downloadingSlot === 'primary' ? 0.75 : 1 }}
                          >
                            {downloadingSlot === 'primary' ? '⏳ Baixando MP3 (V1)...' : '⬇ Baixar MP3 (V1)'}
                          </button>
                        </div>
                      </>
                    )}

                    {!isPaid && <AvisoPrevia60s />}
                  </div>
                )}

                {/* Audio Player 2 */}
                {secondAudioUrl && (
                  <div
                    style={isPaid ? {
                      ...styles.audioPlayerContainer,
                      backgroundColor: 'rgba(255,255,255,0.05)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      backdropFilter: 'blur(6px)',
                    } : {
                      backgroundColor: '#ffffff',
                      borderRadius: '16px',
                      padding: '16px',
                      border: '1.5px solid #fce7f3',
                      boxShadow: '0 4px 14px rgba(236, 72, 153, 0.06)',
                      width: '100%',
                      boxSizing: 'border-box',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                      <h4 style={{ fontSize: '0.96rem', margin: 0, fontWeight: '700', color: isPaid ? '#f1f5f9' : '#ec4899', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Headphones size={16} aria-hidden="true" /> Prévia (Versão 2)
                      </h4>
                      {isPaid ? (
                        <span style={{ fontSize: '0.7rem', color: '#c084fc', backgroundColor: 'rgba(168,85,247,0.12)', padding: '3px 9px', borderRadius: '10px', border: '1px solid rgba(168,85,247,0.3)', fontWeight: '700' }}>
                          Estúdio NSMusic
                        </span>
                      ) : (
                        <Volume2 size={18} color="#ec4899" aria-hidden="true" />
                      )}
                    </div>

                    {audioReadyState.second !== 'ready' && (
                      <div style={{ padding: '16px 0', textAlign: 'center' }}>
                        {audioReadyState.second === 'failed' ? (
                          <>
                            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '10px' }}>
                              Não conseguimos carregar o áudio agora. Isso costuma resolver em instantes.
                            </p>
                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                              <button type="button" onClick={() => handleAudioRetryClick('second')} className="btn btn-secondary" style={{ padding: '8px 16px', fontSize: '0.82rem' }}>
                                Tentar novamente
                              </button>
                              <a
                                href={`${linkWhatsapp(whatsappSuporte, `Olá! Não consigo carregar a prévia do pedido #${orderId || ''} (${order?.honoreeName || 'música personalizada'}).`)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="entrega-whatsapp-btn"
                                style={{ padding: '8px 16px', fontSize: '0.82rem' }}
                              >
                                Falar no WhatsApp 📲
                              </a>
                            </div>
                          </>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '10px 0' }}>
                            <div style={styles.spinner} />
                            <span style={{ fontSize: '0.84rem', color: '#64748b' }}>Preparando sua prévia...</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Custom Player Controls Versão 2 (Imagem 4) */}
                    {audioReadyState.second === 'ready' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '6px' }}>
                        {/* Play/Pause Button */}
                        <button
                          type="button"
                          onClick={() => toggleAudioPlay('second')}
                          aria-label={audioProgress.second.isPlaying ? 'Pausar versão 2' : 'Tocar versão 2'}
                          style={{
                            width: '44px',
                            height: '44px',
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #f472b6 0%, #ec4899 100%)',
                            border: 'none',
                            color: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            boxShadow: '0 3px 10px rgba(236, 72, 153, 0.35)',
                            flexShrink: 0,
                          }}
                        >
                          {audioProgress.second.isPlaying ? (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                              <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                            </svg>
                          ) : (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: '2px' }}>
                              <path d="M8 5v14l11-7z" />
                            </svg>
                          )}
                        </button>

                        {/* Scrubber & Timestamps */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <input
                            type="range"
                            min="0"
                            max={isPaid ? (audioProgress.second.duration || 60) : 60}
                            step="0.5"
                            value={Math.min(audioProgress.second.currentTime, isPaid ? (audioProgress.second.duration || 60) : 60)}
                            onChange={(e) => handleAudioSeek('second', e.target.value)}
                            style={{
                              width: '100%',
                              height: '6px',
                              borderRadius: '999px',
                              accentColor: '#ec4899',
                              cursor: 'pointer',
                              outline: 'none',
                              display: 'block',
                            }}
                          />
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', color: '#64748b', fontWeight: '600', marginTop: '4px' }}>
                            <span>{formatAudioTime(audioProgress.second.currentTime, !isPaid)}</span>
                            <span>{isPaid ? formatAudioTime(audioProgress.second.duration) : '0:60'}</span>
                          </div>
                        </div>
                      </div>
                    )}

                    <audio
                      key={secondAudioUrl}
                      ref={secondAudioElRef}
                      controlsList={!isPaid ? "nodownload noplaybackrate" : undefined}
                      onContextMenu={(e) => !isPaid && e.preventDefault()}
                      onLoadedMetadata={(e) => {
                        const d = Number(e.currentTarget.duration);
                        if (Number.isFinite(d) && d > 0) {
                          setAudioProgress((prev) => ({
                            ...prev,
                            second: { ...prev.second, duration: d },
                          }));
                        }
                      }}
                      onDurationChange={(e) => {
                        const d = Number(e.currentTarget.duration);
                        if (Number.isFinite(d) && d > 0) {
                          setAudioProgress((prev) => ({
                            ...prev,
                            second: { ...prev.second, duration: d },
                          }));
                        }
                      }}
                      onTimeUpdate={(e) => {
                        handleAudioTimeUpdate(e);
                        const cur = e.target.currentTime;
                        const dur = Number(e.target.duration);
                        setAudioProgress((prev) => ({
                          ...prev,
                          second: {
                            currentTime: cur,
                            duration: (Number.isFinite(dur) && dur > 0) ? dur : (prev.second.duration || 60),
                            isPlaying: !e.target.paused,
                          },
                        }));
                      }}
                      onCanPlay={() => handleAudioReady('second')}
                      onError={() => handleAudioError('second')}
                      onPlay={() => {
                        markPreviewListened(orderId);
                        if (secondAudioElRef.current && secondAudioElRef.current.currentTime < 55) {
                          previaModalDisparadoRef.current = false;
                        }
                        setAudioProgress((prev) => ({
                          ...prev,
                          second: { ...prev.second, isPlaying: true },
                          primary: { ...prev.primary, isPlaying: false },
                        }));
                        if (primaryAudioElRef.current && !primaryAudioElRef.current.paused) {
                          primaryAudioElRef.current.pause();
                        }
                      }}
                      onPause={() => {
                        setAudioProgress((prev) => ({
                          ...prev,
                          second: { ...prev.second, isPlaying: false },
                        }));
                      }}
                      onEnded={() => {
                        setAudioProgress((prev) => ({
                          ...prev,
                          second: { ...prev.second, isPlaying: false, currentTime: 0 },
                        }));
                        triggerPreviaEncerrada();
                      }}
                      style={{ display: 'none' }}
                      src={secondAudioUrl}
                    />

                    {isPaid && audioReadyState.second === 'ready' && (
                      <div style={{ ...styles.downloadGrid, marginTop: '16px' }}>
                        <button
                          type="button"
                          onClick={() => handleDownload(secondAudioUrl, `Musica_V2_${order?.honoreeName || 'Homenagem'}.mp3`, 'second')}
                          disabled={downloadingSlot === 'second'}
                          className="btn"
                          style={{ ...styles.downloadBtn, border: '1.5px solid rgba(255,255,255,0.25)', background: 'rgba(255,255,255,0.08)', color: '#fff', cursor: downloadingSlot === 'second' ? 'not-allowed' : 'pointer', opacity: downloadingSlot === 'second' ? 0.75 : 1 }}
                        >
                          {downloadingSlot === 'second' ? '⏳ Baixando MP3 (V2)...' : '⬇ Baixar MP3 (V2 Bônus)'}
                        </button>
                      </div>
                    )}

                    {!isPaid && <AvisoPrevia60s />}
                  </div>
                )}

                {/* Atalho para a escada de preços. O aviso de prévia limitada saiu daqui e foi para
                    dentro de cada player (AvisoPrevia60s) — ver o comentário do componente. */}
                {!isPaid && (
                  <button
                    type="button"
                    onClick={() => {
                      document.getElementById('pagamento')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      width: '100%',
                      padding: '14px 16px',
                      backgroundColor: '#f5f3ff',
                      border: '1px solid #ede9fe',
                      borderRadius: '16px',
                      textAlign: 'center',
                      cursor: 'pointer',
                      boxSizing: 'border-box',
                    }}
                  >
                    <div
                      style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '11px',
                        backgroundColor: '#ede9fe',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '1.05rem',
                        flexShrink: 0,
                      }}
                    >
                      🎵
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '0.88rem', fontWeight: '800', color: '#5b21b6', lineHeight: 1.35 }}>
                        Escolha o plano de pagamento abaixo
                      </div>
                      <div style={{ fontSize: '0.8rem', color: '#6d28d9', fontWeight: '500', lineHeight: 1.4 }}>
                        e libere as 2 músicas completas em MP3 HD com os extras que preferir.
                      </div>
                    </div>

                    <span style={{ fontSize: '1.1rem', color: '#8b5cf6', flexShrink: 0 }} aria-hidden="true">⌄</span>
                  </button>
                )}

                {/* Card WhatsApp: Não encontrou o estilo ideal? (Imagem 1) */}
                {!isPaid && (
                  <div
                    style={{
                      marginTop: '4px',
                      backgroundColor: '#f0fdf4',
                      border: '1.5px solid #bbf7d0',
                      borderRadius: '18px',
                      padding: '18px 16px',
                      boxShadow: '0 4px 14px rgba(34, 197, 94, 0.08)',
                      position: 'relative',
                      overflow: 'hidden',
                    }}
                  >
                    {/* Balões de conversa em marca d'água, como no layout aprovado. */}
                    <div aria-hidden="true" style={{ position: 'absolute', top: '14px', right: '-10px', display: 'flex', flexDirection: 'column', gap: '8px', pointerEvents: 'none' }}>
                      <div style={{ width: '74px', height: '40px', borderRadius: '14px', backgroundColor: 'rgba(34, 197, 94, 0.08)' }} />
                      <div style={{ width: '54px', height: '34px', borderRadius: '12px', backgroundColor: 'rgba(34, 197, 94, 0.08)', marginLeft: '16px' }} />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', position: 'relative' }}>
                      <div
                        style={{
                          width: '46px',
                          height: '46px',
                          borderRadius: '50%',
                          background: 'linear-gradient(135deg, #25D366 0%, #16a34a 100%)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          boxShadow: '0 4px 12px rgba(34, 197, 94, 0.3)',
                        }}
                      >
                        <IconeWhatsApp size={26} />
                      </div>
                      <div>
                        <h5 style={{ fontSize: '1.02rem', fontWeight: '800', color: '#166534', margin: '0 0 4px 0' }}>
                          Não encontrou o estilo ideal?
                        </h5>
                        <p style={{ fontSize: '0.84rem', color: '#334155', margin: 0, lineHeight: '1.4' }}>
                          Fale com a nossa equipe no WhatsApp e fazemos a sua música do seu jeito!
                        </p>
                      </div>
                    </div>

                    {/* Os três selos numa linha só. Os rótulos são curtos por necessidade, não por
                        estilo: medido num card de 375px, "Produções personalizadas" e "Tiramos suas
                        dúvidas" por extenso somam 308px de texto para 306px de espaço — não cabem
                        nem a 8px, tamanho em que ninguém leria. Encurtando, cabem a 11,5px. */}
                    <div style={{ display: 'flex', flexWrap: 'nowrap', justifyContent: 'space-between', gap: '5px', margin: '14px 0 14px 2px' }}>
                      {['Atendimento rápido', 'Personalizado', 'Tira dúvidas'].map((item) => (
                        <div key={item} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: 'clamp(0.68rem, 3vw, 0.8rem)', color: '#334155', fontWeight: '600', whiteSpace: 'nowrap' }}>
                          <span
                            aria-hidden="true"
                            style={{
                              width: '14px',
                              height: '14px',
                              borderRadius: '50%',
                              backgroundColor: '#22c55e',
                              color: '#ffffff',
                              fontSize: '0.55rem',
                              fontWeight: '900',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            ✓
                          </span>
                          {item}
                        </div>
                      ))}
                    </div>

                    <a
                      href={`${linkWhatsapp(whatsappSuporte, `Olá! Ouvi a prévia do pedido #${orderId || ''} (${order?.honoreeName || 'música personalizada'}) e gostaria de falar com a equipe sobre o estilo.`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px',
                        padding: '12px 18px',
                        fontSize: '0.95rem',
                        fontWeight: '700',
                        borderRadius: '12px',
                        background: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)',
                        color: '#ffffff',
                        textDecoration: 'none',
                        boxShadow: '0 4px 14px rgba(22, 163, 74, 0.28)',
                        width: '100%',
                        cursor: 'pointer',
                        position: 'relative',
                      }}
                    >
                      <IconeWhatsApp size={20} />
                      <span>Falar no WhatsApp →</span>
                    </a>
                  </div>
                )}
              </div>

              {/* SLOT 2 (Desktop: Col 2 Top / Mobile: Item 2): Letra Oficial da Música */}
              <div className="entrega-grid-col-2-top" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div
                  style={isPaid ? {
                    ...styles.lyricsSide,
                    backgroundColor: 'rgba(255, 255, 255, 0.05)',
                    background: 'linear-gradient(180deg, rgba(236, 72, 153, 0.08) 0%, rgba(168, 85, 247, 0.04) 100%)',
                    border: '1.5px solid rgba(236, 72, 153, 0.3)',
                    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
                  } : styles.lyricsSide}
                  className="entrega-lyrics-card glass-card"
                >
                  <h3 style={{ fontSize: '1.25rem', marginBottom: '16px', fontFamily: isPaid ? 'var(--font-family-gala)' : 'var(--font-family-title)', color: isPaid ? '#f472b6' : 'var(--primary)' }}>
                    Letra Oficial
                  </h3>
                  <pre style={isPaid ? { ...styles.lyricsText, color: '#e2e8f0' } : styles.lyricsText}>{order.lyrics || order.sunoTracks?.[0]?.prompt || 'Letra ainda não gerada para esta composição.'}</pre>
                </div>
              </div>

              {/* SLOT 3 (Desktop: Col 1 Bottom / Mobile: Item 3): Checkout PIX ou Vídeo/QR/Playback */}
              <div className="entrega-grid-col-1-bottom" style={styles.mediaSide}>

                {/* O editor de vídeo usa o workspace dedicado acima. */}

                {/* SE PAGO: QR Code section */}
                {isPaid ? (
                  <div
                    className="entrega-qr-card glass-card"
                    style={{
                      backgroundColor: 'rgba(255, 255, 255, 0.05)',
                      background: 'linear-gradient(135deg, rgba(255, 255, 255, 0.07) 0%, rgba(255, 255, 255, 0.02) 100%)',
                      border: '1.5px solid rgba(236, 72, 153, 0.3)',
                      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
                      color: '#ffffff',
                    }}
                  >
                    <div style={{ flex: 1, width: '100%', minWidth: 0 }}>
                      <h4 style={{ fontSize: '1.05rem', marginBottom: '8px', fontFamily: 'var(--font-family-title)', color: '#ffffff' }}>Compartilhar Homenagem</h4>
                      <p style={{ fontSize: '0.85rem', color: '#cbd5e1', lineHeight: '1.4' }}>
                        Envie o link exclusivo ou salve o QR Code para compartilhar essa linda homenagem diretamente com quem você ama!
                      </p>

                      {faixasDoPedido.length > 1 && (
                        <div style={{ marginTop: '12px', textAlign: 'left' }}>
                          <p style={{ fontSize: '0.8rem', fontWeight: '700', marginBottom: '8px', color: '#ffffff' }}>
                            Qual versão a pessoa vai ouvir na página de presente?
                          </p>
                          {faixasDoPedido.map((url, i) => {
                            const marcada = musicaHomenagem
                              ? musicaHomenagem === url
                              : (order?.homenagemMusicaUrl ? order.homenagemMusicaUrl === url : i === 0);
                            return (
                              <label
                                key={url}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '10px',
                                  padding: '8px 10px',
                                  borderRadius: '8px',
                                  border: `1.5px solid ${marcada ? '#ec4899' : 'rgba(255,255,255,0.18)'}`,
                                  background: marcada ? 'rgba(236, 72, 153, 0.14)' : 'rgba(0,0,0,0.25)',
                                  marginBottom: '6px',
                                  cursor: 'pointer',
                                }}
                              >
                                <input
                                  type="radio"
                                  name="musica-homenagem"
                                  checked={marcada}
                                  onChange={() => escolherMusicaHomenagem(url, i)}
                                />
                                <span style={{ fontSize: '0.8rem', fontWeight: '600', minWidth: '56px', color: '#ffffff' }}>
                                  Versão {i + 1}
                                </span>
                                <audio controls src={formatAudioUrl(url)} style={{ flex: 1, height: '30px', minWidth: 0 }} />
                              </label>
                            );
                          })}
                          <p style={{ fontSize: '0.72rem', color: '#94a3b8', margin: '2px 0 0' }}>
                            {salvandoMusicaHomenagem
                              ? 'Salvando...'
                              : 'A outra versão continua disponível aqui para você baixar.'}
                          </p>
                        </div>
                      )}
                      <div className="entrega-qr-buttons">
                        <button
                          type="button"
                          onClick={handleCopyLink}
                          className="btn btn-primary"
                          style={{
                            padding: '8px 16px',
                            fontSize: '0.82rem',
                            fontWeight: '700',
                            border: 'none',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            borderRadius: '8px',
                            minHeight: '44px',
                          }}
                        >
                          <>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? 'Link Copiado!' : 'Copiar Link'}</>
                        </button>
                        <a
                          href={sharePagePath || `/h/${orderId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-secondary"
                          style={{
                            padding: '8px 14px',
                            fontSize: '0.82rem',
                            fontWeight: '600',
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            color: '#ffffff',
                            border: '1px solid rgba(255,255,255,0.2)',
                            background: 'rgba(255,255,255,0.08)',
                            borderRadius: '8px',
                            minHeight: '44px',
                          }}
                        >
                          <Eye size={15} aria-hidden="true" /> Página do Homenageado
                        </a>
                        <a
                          href={qrCodeUrl}
                          download={`qrcode-${order?.orderNumber}.png`}
                          className="btn btn-secondary"
                          style={{
                            padding: '8px 14px',
                            fontSize: '0.82rem',
                            fontWeight: '600',
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            color: '#ffffff',
                            border: '1px solid rgba(255,255,255,0.2)',
                            background: 'rgba(255,255,255,0.08)',
                            borderRadius: '8px',
                            minHeight: '44px',
                          }}
                        >
                          <Download size={15} aria-hidden="true" /> Salvar QR Code
                        </a>
                      </div>
                    </div>
                    <img src={qrCodeUrl} alt="QR Code" style={{ ...styles.qrImg, backgroundColor: '#ffffff', padding: '6px', borderRadius: '10px' }} />
                  </div>
                ) : null}

                {/* Add-on de playback (instrumental). A separação vocal roda sempre na Kie.ai:
                    música gerada lá é referenciada por sunoTaskId; música gerada na VPS própria,
                    pela URL do MP3 (ver src/lib/playback.js). Sem uma dessas referências o playback
                    não teria como ser gerado, e ninguém deve pagar por isso. */}
                {isPaid && order?.audioIds?.length > 0
                  && (order?.sunoProvider && order.sunoProvider !== 'kie' ? Boolean(order?.audioUrl) : Boolean(order?.sunoTaskId)) && (
                  <div id="card-playback"><PlaybackAddonCard orderId={orderId} order={order} /></div>
                )}

                {/* Add-on de Vídeo Karaokê (letra sincronizada estilo karaokê + playback instrumental 16:9 HD) */}
                {isPaid && Boolean(order?.audioUrl || order?.audioFiles?.length > 0 || order?.audioIds?.length > 0) && (
                  <KaraokeAddonCard orderId={orderId} order={order} />
                )}

                {/* Add-on de Voz Personalizada do Cliente (clonagem de voz via IA) */}
                {isPaid && Boolean(order?.audioUrl || order?.audioFiles?.length > 0 || order?.audioIds?.length > 0) && (
                  <VozClienteAddonCard key={orderId} orderId={orderId} order={order} />
                )}

                {!isPaid && (
                  /* SE PENDENTE: Bloco de Pagamento PIX Instantâneo no Padrão Capivarinha Love (/criar) */
                  <div
                    id="pagamento"
                    style={{
                      maxWidth: '36rem',
                      margin: '0 auto',
                      width: '100%',
                      scrollMarginTop: '80px',
                    }}
                  >
                    <div style={{ textAlign: 'center', marginBottom: '18px' }}>
                      <span className="wz-guide" style={{ color: '#E32B6D', fontSize: '0.8rem', fontWeight: '800', letterSpacing: '0.04em' }}>
                        LIBERAÇÃO IMEDIATA • ESCOLHA SEU PRESENTE
                      </span>
                      <h2 className="wz-t" style={{ fontSize: '1.45rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', margin: '8px 0 6px', color: '#1e293b' }}>
                        <span>🎁</span> Escolha o seu presente
                      </h2>
                      <p className="wz-s" style={{ fontSize: '0.88rem', color: '#64748b', margin: '0 auto', maxWidth: '440px', lineHeight: 1.45 }}>
                        Ao escolher qualquer opção, você libera o download imediato das suas músicas completas sem corte e ganha <strong>+2 músicas de bônus</strong>!
                      </p>
                    </div>

                    {promo && (
                      <div style={{ background: '#fdf2f8', border: '1.5px solid #fbcfe8', borderRadius: '16px', padding: '14px 16px', marginBottom: '16px', textAlign: 'center' }}>
                        <p style={{ margin: 0, fontSize: '0.92rem', color: '#db2777', fontWeight: '800' }}>
                          🎁 Oferta Especial Liberada!
                        </p>
                        <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: '#9d174d' }}>
                          Pague apenas <strong>R$ {valorCobrado.toFixed(2).replace('.', ',')}</strong> para liberar as versões completas e ganhe o Vídeo Homenagem de brinde!
                        </p>
                      </div>
                    )}

                    {/* Lista de Presentes no padrão idêntico a /criar */}
                    {!promo && (
                      <div className="presente-list">
                        {pacotesEntrega.map((pacote) => {
                          const isSelected = selectedPackage === pacote.sku;
                          return (
                            <div
                              key={pacote.sku}
                              className={`presente-card ${isSelected ? 'on' : ''}`}
                              onClick={() => handleSelectPackageEntrega(pacote.sku)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  handleSelectPackageEntrega(pacote.sku);
                                }
                              }}
                            >
                              {pacote.destaque && (
                                <span className={pacote.destaqueClass || 'badge-mais-escolhido'}>
                                  {pacote.destaque}
                                </span>
                              )}
                              <div className="presente-radio">
                                {isSelected && <div className="presente-radio-dot" />}
                              </div>
                              <div className="presente-content">
                                <div className="presente-header">
                                  <h3 className="presente-title">{pacote.icone} {pacote.nomePacote}</h3>
                                  <span className="presente-price">R$ {pacote.valor.toFixed(2).replace('.', ',')}</span>
                                </div>
                                <p className="presente-desc">{pacote.desc}</p>
                                {seloRedes(pacote.sku) && <span style={SeloRedesEstilo(seloRedes(pacote.sku).tipo)}>{seloRedes(pacote.sku).texto}</span>}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Box de Pagamento PIX Instantâneo no padrão de /criar */}
                    <div style={{ backgroundColor: '#ffffff', borderRadius: '20px', border: '1.5px solid #F1E4E8', padding: '22px 20px', boxShadow: '0 4px 18px rgba(0,0,0,0.03)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
                        <div
                          style={{
                            width: '38px',
                            height: '38px',
                            borderRadius: '10px',
                            backgroundColor: '#ecfdf5',
                            border: '1px solid #a7f3d0',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '1.15rem',
                            flexShrink: 0,
                          }}
                        >
                          ⚡
                        </div>
                        <div>
                          <h3 style={{ fontSize: '1.2rem', color: '#0f172a', fontWeight: '800', margin: 0 }}>
                            Pagamento via PIX Instantâneo
                          </h3>
                          <span style={{ fontSize: '0.78rem', color: '#059669', fontWeight: '700' }}>
                            ✓ Liberação automática e imediata
                          </span>
                        </div>
                      </div>

                      {pixLoading ? (
                        <div style={{ textAlign: 'center', padding: '24px 16px' }}>
                          <div style={styles.spinner} />
                          <p style={{ fontSize: '0.88rem', marginTop: '12px', color: 'var(--text-muted)' }}>Gerando PIX com aprovação instantânea...</p>
                        </div>
                      ) : pixError ? (
                        <div style={{ textAlign: 'center', padding: '12px 8px' }}>
                          <p style={{ fontSize: '0.95rem', fontWeight: '700', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            {pixError}
                          </p>
                          <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: '16px' }}>
                            Sua música está salva e o pedido continua valendo. Tente de novo em alguns instantes.
                          </p>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <button
                              type="button"
                              onClick={() => handleGeneratePix(selectedPackage, false, valorEscolhido)}
                              className="btn btn-primary"
                              style={{ width: '100%', padding: '14px', fontSize: '1rem', fontWeight: 'bold', background: 'linear-gradient(135deg, #059669 0%, #047857 100%)', border: 'none', color: '#fff', cursor: 'pointer', borderRadius: '12px' }}
                            >
                              <RefreshCw size={16} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} /> Tentar gerar o PIX novamente
                            </button>
                            {cartaoEmbutido('o1') || (
<button
                              type="button"
                              onClick={() => handlePayWithCard('o1')}
                              disabled={isPayingCard}
                              style={{
                                padding: '14px',
                                fontSize: '1rem',
                                fontWeight: '800',
                                borderRadius: '12px',
                                background: '#ffffff',
                                color: '#1e293b',
                                border: '1.5px solid #cbd5e1',
                                cursor: isPayingCard ? 'default' : 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px',
                                width: '100%'
                              }}
                            >
                              {isPayingCard ? '⏳ Abrindo Checkout Seguro...' : `💳 Pagar com Cartão de Crédito (R$ ${valorCobrado.toFixed(2).replace('.', ',')})`}
                            </button>)}
{cardError && <p role="alert" style={{ margin: '10px 0 0', padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.9rem', lineHeight: 1.4 }}>{cardError}</p>}
                          </div>
                            </div>
                          ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '6px' }}>
                          {!pixInfo?.qrCode ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                              <button
                                type="button"
                                disabled={pixLoading || isPayingCard}
                                onClick={() => handleGeneratePix(selectedPackage, false, valorEscolhido)}
                                className="btn btn-primary"
                                style={{
                                  padding: '16px',
                                  fontSize: '1.05rem',
                                  fontWeight: '800',
                                  borderRadius: '14px',
                                  background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                                  boxShadow: '0 4px 16px rgba(5, 150, 105, 0.3)',
                                  border: 'none',
                                  color: '#fff',
                                  cursor: (pixLoading || isPayingCard) ? 'default' : 'pointer',
                                  width: '100%',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '8px'
                                }}
                              >
                                {pixLoading ? '⏳ Gerando PIX...' : `⚡ Pagar com PIX (R$ ${valorCobrado.toFixed(2).replace('.', ',')})`}
                              </button>

                              {cartaoEmbutido('o2') || (
<button
                                type="button"
                                disabled={pixLoading || isPayingCard}
                                onClick={() => handlePayWithCard('o2')}
                                style={{
                                  padding: '16px',
                                  fontSize: '1.05rem',
                                  fontWeight: '800',
                                  borderRadius: '14px',
                                  background: '#ffffff',
                                  color: '#1e293b',
                                  border: '1.5px solid #cbd5e1',
                                  cursor: (pixLoading || isPayingCard) ? 'default' : 'pointer',
                                  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '8px',
                                  width: '100%'
                                }}
                              >
                                {isPayingCard ? '⏳ Abrindo Checkout Seguro...' : `💳 Pagar com Cartão de Crédito (R$ ${valorCobrado.toFixed(2).replace('.', ',')})`}
                              </button>)}
{cardError && <p role="alert" style={{ margin: '10px 0 0', padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.9rem', lineHeight: 1.4 }}>{cardError}</p>}
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px', background: '#f8fafc', padding: '24px 20px', borderRadius: '20px', border: '1.5px solid #e2e8f0', maxWidth: '100%', width: '100%', boxSizing: 'border-box' }}>
                              <span style={{ fontSize: '0.88rem', color: '#059669', fontWeight: '800', backgroundColor: '#ecfdf5', padding: '4px 14px', borderRadius: '999px', border: '1px solid #a7f3d0' }}>
                                ✅ QR Code PIX Gerado com Sucesso!
                              </span>

                              {pixPollingTimedOut && (
                                <div style={{ width: '100%', padding: '12px 16px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', color: '#92400e', fontSize: '0.85rem', textAlign: 'center' }}>
                                  Ainda não recebemos a confirmação automática deste pagamento. Se você já pagou, clique em &quot;Já paguei&quot; abaixo.
                                </div>
                              )}

                              <div style={{ textAlign: 'center' }}>
                                <p style={{ fontSize: '0.86rem', color: '#475569', marginBottom: '10px' }}>
                                  Abra o app do seu banco e aponte a câmera para o QR Code:
                                </p>
                                <PixQrCode payload={pixInfo.qrCode} />
                              </div>

                              <div style={{ textAlign: 'center' }}>
                                <p style={{ fontSize: '0.84rem', color: '#64748b', margin: '0 0 2px' }}>
                                  Você vai pagar
                                </p>
                                <p style={{ fontSize: '1.9rem', fontWeight: '800', color: '#059669', margin: '0 0 6px', lineHeight: 1 }}>
                                  R$ {valorCobrado.toFixed(2).replace('.', ',')}
                                </p>
                              </div>

                              <div style={{ width: '100%' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                  <label htmlFor="pix-copia-cola-musica" style={{ fontSize: '0.8rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
                                    Ou use o código PIX Copia e Cola:
                                  </label>
                                  <span style={{ fontSize: '0.72rem', color: pixCopied ? 'var(--success)' : '#64748b', fontWeight: '600' }}>
                                    {pixCopied ? '✅ Copiado!' : '👆 Clique na caixa para copiar'}
                                  </span>
                                </div>
                                <textarea
                                  id="pix-copia-cola-musica"
                                  readOnly
                                  value={pixInfo.qrCode}
                                  onClick={() => copiarPixMusica()}
                                  title="Clique para copiar o código Pix"
                                  style={{
                                    width: '100%',
                                    height: '70px',
                                    background: pixCopied ? '#ecfdf5' : '#FFFFFF',
                                    color: '#0f172a',
                                    border: `1.5px solid ${pixCopied ? 'var(--success)' : 'var(--border-color)'}`,
                                    borderRadius: '12px',
                                    padding: '10px',
                                    fontSize: '0.78rem',
                                    fontFamily: 'monospace',
                                    resize: 'none',
                                    cursor: 'pointer',
                                    boxSizing: 'border-box'
                                  }}
                                />
                              </div>

                              <div style={{ display: 'flex', gap: '10px', width: '100%', flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  onClick={() => copiarPixMusica()}
                                  style={{
                                    flex: '1 1 140px',
                                    padding: '14px',
                                    borderRadius: '12px',
                                    border: 'none',
                                    background: pixCopied ? 'var(--success)' : 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                                    color: '#FFFFFF',
                                    fontWeight: 'bold',
                                    fontSize: '0.95rem',
                                    cursor: 'pointer',
                                    boxShadow: '0 4px 14px rgba(5, 150, 105, 0.3)'
                                  }}
                                >
                                  <>{pixCopied ? <Check size={16} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} /> : <Copy size={16} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />} {pixCopied ? 'Copiado!' : 'Copiar PIX'}</>
                                </button>

                                {(pixInfo.paymentId || order?.paymentIntentId) && (
                                  <button
                                    type="button"
                                    onClick={handleCheckPayment}
                                    disabled={checandoPagamento}
                                    style={{
                                      flex: '1 1 140px',
                                      padding: '14px',
                                      borderRadius: '12px',
                                      border: '1.5px solid #059669',
                                      background: 'transparent',
                                      color: '#059669',
                                      fontWeight: 'bold',
                                      fontSize: '0.95rem',
                                      cursor: checandoPagamento ? 'default' : 'pointer',
                                      opacity: checandoPagamento ? 0.65 : 1,
                                    }}
                                  >
                                    <>{!checandoPagamento && <CheckCircle2 size={16} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />} {checandoPagamento ? 'Verificando...' : 'Já paguei'}</>
                                  </button>
                                )}
                              </div>

                              {checagemMsg && (
                                <p style={{ fontSize: '0.82rem', color: checagemMsg.startsWith('✅') ? 'var(--success)' : 'var(--text-muted)', margin: '4px 0 0', textAlign: 'center', lineHeight: 1.4 }}>
                                  {checagemMsg}
                                </p>
                              )}

                              <div style={{ textAlign: 'center', marginTop: '10px', paddingTop: '10px', borderTop: '1px dashed #cbd5e1', width: '100%' }}>
                                <span style={{ fontSize: '0.84rem', color: '#64748b' }}>Prefere pagar no Cartão de Crédito? </span>
                                {cartaoEmbutido('o3') || (
<button
                                  type="button"
                                  onClick={() => handlePayWithCard('o3')}
                                  disabled={isPayingCard}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    color: '#059669',
                                    fontWeight: '800',
                                    fontSize: '0.84rem',
                                    cursor: 'pointer',
                                    padding: '0 4px',
                                    textDecoration: 'underline',
                                  }}
                                >
                                  {isPayingCard ? 'Abrindo Cartão...' : 'Pagar no Cartão 💳'}
                                </button>)}
                              </div>

                              {/* Botão para trocar de pacote caso o cliente queira mudar */}
                              <button
                                type="button"
                                onClick={() => {
                                  setPixInfo({ qrCode: '', qrCodeBase64: '', paymentId: '' });
                                }}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  color: '#64748b',
                                  fontSize: '0.8rem',
                                  textDecoration: 'underline',
                                  cursor: 'pointer',
                                  marginTop: '4px'
                                }}
                              >
                                Trocar pacote ou valor
                              </button>

                              {pixInfo.provider === 'static' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', marginTop: '8px' }}>
                                  <input
                                    ref={receiptInputRef}
                                    type="file"
                                    accept="image/*,application/pdf"
                                    style={{ display: 'none' }}
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      if (file) handleReceiptUpload(file);
                                      e.target.value = '';
                                    }}
                                  />
                                  <button
                                    type="button"
                                    disabled={receiptStatus === 'uploading'}
                                    onClick={() => receiptInputRef.current?.click()}
                                    style={{
                                      width: '100%',
                                      padding: '14px',
                                      borderRadius: '10px',
                                      border: 'none',
                                      background: receiptStatus === 'uploading' ? 'var(--border-color)' : 'linear-gradient(135deg, #2563eb 0%, #1e40af 100%)',
                                      color: '#FFFFFF',
                                      fontWeight: 'bold',
                                      fontSize: '0.95rem',
                                      cursor: receiptStatus === 'uploading' ? 'default' : 'pointer',
                                      boxShadow: '0 4px 14px rgba(37, 99, 235, 0.3)'
                                    }}
                                  >
                                    {receiptStatus === 'uploading' ? '⏳ Analisando...' : '📎 Anexar comprovante'}
                                  </button>
                                  {receiptStatus === 'failed' && (
                                    <a
                                      href={`${linkWhatsapp(whatsappSuporte, `Olá! Acabei de pagar o pedido *#${orderId}* (R$ ${valorCobrado.toFixed(2)}). Segue o comprovante:`)}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{
                                        width: '100%',
                                        padding: '14px',
                                        borderRadius: '10px',
                                        border: 'none',
                                        background: 'linear-gradient(135deg, #25D366 0%, #128C7E 100%)',
                                        color: '#FFFFFF',
                                        fontWeight: 'bold',
                                        fontSize: '0.95rem',
                                        cursor: 'pointer',
                                        boxShadow: '0 4px 14px rgba(37, 211, 102, 0.3)',
                                        textDecoration: 'none',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px'
                                      }}
                                    >
                                      <MessageCircle size={18} aria-hidden="true" /> Mandar no WhatsApp
                                    </a>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '8px', textAlign: 'center', margin: '8px 0 0' }}>
                            {pixInfo?.provider === 'static'
                              ? 'Anexe o comprovante logo após pagar para liberar na hora.'
                              : 'A liberação é automática assim que o pagamento for confirmado. Não precisa enviar comprovante.'}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}

              </div>

              {/* SLOT 4 (Desktop: Col 2 Bottom / Mobile: Item 4): ExtrasVitrine e Banners */}
              <div className="entrega-grid-col-2-bottom" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                {/* A vitrine de extras saiu daqui em 21/09/2026. A escada de impacto, no bloco de
                    pagamento, já oferece Carta, Vídeo e Retrospectiva como brinde por faixa —
                    listar os mesmos produtos de novo, com preço avulso, competia com a própria
                    escada e dava a impressão de que o cliente teria de pagar duas vezes. */}

                {/* Banner interativo da Retrospectiva — só aparece se o cliente AINDA NÃO comprou */}
                {!jaTemRetrospectiva && (
                  <div
                    onClick={() => {
                      setAbaProduto('retrospectiva');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        setAbaProduto('retrospectiva');
                        if (typeof window !== 'undefined') {
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }
                      }
                    }}
                    className="glass-card"
                    style={{
                      cursor: 'pointer',
                      padding: '16px',
                      borderRadius: '16px',
                      border: '1px solid rgba(236, 72, 153, 0.35)',
                      background: 'linear-gradient(135deg, rgba(88, 28, 135, 0.25) 0%, rgba(236, 72, 153, 0.15) 100%)',
                      textAlign: 'center',
                      boxShadow: '0 10px 30px rgba(0,0,0,0.3)',
                      transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                      boxSizing: 'border-box',
                      width: '100%',
                      maxWidth: '100%',
                    }}
                    aria-label="Ir para a aba da Retrospectiva"
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginBottom: '10px' }}>
                      <span style={{ fontSize: '1.2rem' }}>📖</span>
                      <span style={{ fontFamily: 'var(--font-family-gala)', fontWeight: '700', fontSize: '1rem', color: '#f472b6', letterSpacing: '0.03em' }}>
                        Conheça a sua Retrospectiva
                      </span>
                      <span style={{ color: '#f472b6', fontSize: '0.9rem' }}>➔</span>
                    </div>

                    <div style={{ borderRadius: '12px', overflow: 'hidden', boxShadow: '0 8px 24px rgba(0,0,0,0.4)', margin: '0 auto', maxWidth: '100%' }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/como-funciona-retrospectiva.jpg"
                        alt="Como funciona a sua Retrospectiva. Toque para acessar"
                        style={{ width: '100%', maxWidth: '100%', height: 'auto', display: 'block' }}
                      />
                    </div>

                    <p style={{ margin: '12px 0 4px', fontSize: '0.85rem', color: '#fff', fontWeight: '600' }}>
                      ✨ Toque aqui para ver e montar a sua Retrospectiva
                    </p>
                  </div>
                )}

                {/* Banner interativo da Cartinha — só aparece se o cliente AINDA NÃO comprou */}
                {!jaTemCarta && (
                  <div
                    onClick={() => {
                      setAbaProduto('carta');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        setAbaProduto('carta');
                        if (typeof window !== 'undefined') {
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }
                      }
                    }}
                    className="glass-card"
                    style={{
                      cursor: 'pointer',
                      padding: '16px',
                      borderRadius: '16px',
                      border: '1px solid rgba(236, 72, 153, 0.35)',
                      background: 'linear-gradient(135deg, rgba(88, 28, 135, 0.25) 0%, rgba(236, 72, 153, 0.15) 100%)',
                      textAlign: 'center',
                      boxShadow: '0 10px 30px rgba(0,0,0,0.3)',
                      transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                      boxSizing: 'border-box',
                      width: '100%',
                      maxWidth: '100%',
                    }}
                    aria-label="Ir para a aba da Cartinha Virtual"
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginBottom: '10px' }}>
                      <span style={{ fontSize: '1.2rem' }}>💌</span>
                      <span style={{ fontFamily: 'var(--font-family-gala)', fontWeight: '700', fontSize: '1rem', color: '#f472b6', letterSpacing: '0.03em' }}>
                        Conheça a sua Cartinha Virtual
                      </span>
                      <span style={{ color: '#f472b6', fontSize: '0.9rem' }}>➔</span>
                    </div>

                    <div style={{ borderRadius: '12px', overflow: 'hidden', boxShadow: '0 8px 24px rgba(0,0,0,0.4)', margin: '0 auto', maxWidth: '100%' }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/como-funciona-cartinha.jpg"
                        alt="Como funciona a sua Cartinha Virtual. Toque para acessar"
                        style={{ width: '100%', maxWidth: '100%', height: 'auto', display: 'block' }}
                      />
                    </div>

                    <p style={{ margin: '12px 0 4px', fontSize: '0.85rem', color: '#fff', fontWeight: '600' }}>
                      ✨ Toque aqui para ver e criar a sua Cartinha
                    </p>
                  </div>
                )}

                {/* Banner interativo do Karaokê — só aparece se o cliente AINDA NÃO comprou o karaokê */}
                {!order?.hasKaraokeAccess && !order?.karaokeAddonPaid && (
                  <div
                    onClick={() => {
                      setAbaProduto('karaoke');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    className="glass-card"
                    style={{
                      cursor: 'pointer',
                      padding: '16px',
                      borderRadius: '16px',
                      border: '1px solid rgba(168, 85, 247, 0.4)',
                      background: 'linear-gradient(135deg, rgba(88, 28, 135, 0.3) 0%, rgba(168, 85, 247, 0.15) 100%)',
                      textAlign: 'center',
                      boxShadow: '0 10px 30px rgba(0,0,0,0.3)',
                      transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                      boxSizing: 'border-box',
                      width: '100%',
                      maxWidth: '100%',
                    }}
                    aria-label="Ir para a aba do Vídeo Karaokê"
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginBottom: '8px' }}>
                      <span style={{ fontSize: '1.3rem' }}>🎤</span>
                      <span style={{ fontFamily: 'var(--font-family-gala)', fontWeight: '700', fontSize: '1rem', color: '#e9d5ff', letterSpacing: '0.03em' }}>
                        Transforme em Vídeo Karaokê para Smart TV
                      </span>
                      <span style={{ color: '#c084fc', fontSize: '0.9rem' }}>➔</span>
                    </div>

                    <p style={{ margin: '8px 0 4px', fontSize: '0.85rem', color: '#fff', fontWeight: '600' }}>
                      ✨ Toque aqui para ver e liberar seu Vídeo Karaokê Widescreen 16:9
                    </p>
                  </div>
                )}
              </div>

            </div>
          </div>
          )}

          {/* Aba Minha Voz — clonagem de voz e regeração com a voz do cliente */}
          {isPaid && abaProduto === 'voz' && (
            <div id="card-voz" style={{ maxWidth: '680px', margin: '0 auto', width: '100%' }}>
              <VozClienteAddonCard key={order?.id || orderId} orderId={order?.id || orderId} order={order} />
            </div>
          )}

          {/* Aba Karaokê — add-on isolado da música, vídeo 16:9 HD com legenda animada */}
          {isPaid && abaProduto === 'karaoke' && (
            <div id="card-karaoke"><KaraokeAddonCard orderId={orderId} order={order} /></div>
          )}

          {/* Aba Retrospectiva — add-on isolado da música, tem sua própria página compartilhável
              (/retrospectiva). id preservado pro scroll do pop-up de extras em pedidos antigos que
              ainda apontem pra cá. */}
          {isPaid && abaProduto === 'retrospectiva' && (
            <div id="card-retrospectiva"><RetrospectivaAddonCard orderId={orderId} order={order} onUnlocked={() => setRetrospectivaLiberadaLocal(true)} /></div>
          )}

          {/* Pop-up ao final da prévia para pedidos pendentes */}
          <PreviaEncerradaModal
            isOpen={showPreviaModal && !isPaid}
            onClose={() => setShowPreviaModal(false)}
            onGoToPix={handleIrParaPix}
            honoreeName={order?.honoreeName}

          />

          {/* Aba Carta — add-on com envelope animado e música */}
          {isPaid && abaProduto === 'carta' && (
            <div id="card-carta">
              <CartaAddonCard
                orderId={orderId}
                order={order}
                onUnlocked={() => setCartaLiberadaLocal(true)}
                onCartaCriada={(novoTexto) => {
                  setOrder((prev) => (prev ? { ...prev, cartaTexto: novoTexto, cartaStatus: 'READY' } : prev));
                }}
              />
            </div>
          )}

        </div>
      </main>
    </div>
  );
}

export default function EntregaPedido() {
  return (
    <Suspense fallback={
      <div style={{ ...styles.wrapper, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <div style={styles.spinner} />
        <p style={{ marginTop: '20px', color: 'var(--text-secondary)' }}>Carregando sua página de entrega...</p>
      </div>
    }>
      <EntregaContent />
    </Suspense>
  );
}
