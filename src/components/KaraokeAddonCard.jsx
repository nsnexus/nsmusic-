'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { requestPixCharge } from '@/lib/pixCheckout';
import { copiarTexto, selecionarCampo } from '@/lib/copiarTexto';
import { useWhatsappSuporte, linkWhatsapp } from '@/lib/useWhatsappSuporte';
import {
  GenerationCard,
  GenerationTrackPicker,
  GenerationProgressBox,
  GenerationErrorBox,
  GenerationPixOffer,
  GEN_BTN_PRIMARY,
  GEN_BTN_SUCCESS,
  GEN_BTN_SECONDARY,
} from '@/components/delivery/GenerationShell';

const MAX_PIX_ATTEMPTS = 3;
const PIX_POLLING_MAX_ATTEMPTS = 150; // ~10min
const VIDEO_POLLING_MAX_ATTEMPTS = 90; // ~6min

function faseDoKaraoke(p) {
  if (!p || p < 20) return 'Preparando a música no servidor…';
  if (p < 50) return 'Isolando o instrumental da sua canção…';
  if (p < 65) return 'Sincronizando a letra com o ritmo…';
  if (p < 95) return 'Montando o vídeo karaokê em Full HD…';
  return 'Finalizando e salvando seu vídeo…';
}

export default function KaraokeAddonCard({ orderId, order }) {
  const whatsappSuporte = useWhatsappSuporte();
  const [pixInfo, setPixInfo] = useState({ qrCode: '', paymentId: '' });
  const [loading, setLoading] = useState(false);
  const [pixError, setPixError] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pollingTimedOut, setPollingTimedOut] = useState(false);
  const [pixCopied, setPixCopied] = useState(false);

  const [localKaraokeStatus, setLocalKaraokeStatus] = useState(order?.karaokeStatus || null);
  const [localKaraokeProgress, setLocalKaraokeProgress] = useState(
    typeof order?.karaokeProgress === 'number' ? order.karaokeProgress : null
  );
  const [localKaraokeUrl, setLocalKaraokeUrl] = useState(order?.karaokeUrl || null);
  const [isTriggering, setIsTriggering] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [generationError, setGenerationError] = useState(order?.karaokeError || '');

  const faixas = useMemo(() => (Array.isArray(order?.audioIds) ? order.audioIds : []), [order?.audioIds]);
  const arquivosFaixas = useMemo(() => {
    if (!Array.isArray(order?.audioFiles)) return order?.audioUrl ? [order.audioUrl] : [];
    return order.audioFiles.map((f) => (typeof f === 'string' ? f : f?.url)).filter(Boolean);
  }, [order?.audioFiles, order?.audioUrl]);
  const temEscolha = arquivosFaixas.length > 1;

  const [faixaEscolhida, setFaixaEscolhida] = useState(() => {
    if (order?.karaokeChosenTrackIndex !== undefined && order?.karaokeChosenTrackIndex !== null) {
      return Number(order.karaokeChosenTrackIndex) || 0;
    }
    return 0;
  });

  useEffect(() => {
    if (order?.karaokeUrl && order.karaokeUrl !== localKaraokeUrl) {
      setLocalKaraokeUrl(order.karaokeUrl);
    }
    if (order?.karaokeStatus && order.karaokeStatus !== localKaraokeStatus && !isTriggering) {
      setLocalKaraokeStatus(order.karaokeStatus);
    }
    if (typeof order?.karaokeProgress === 'number') {
      setLocalKaraokeProgress(order.karaokeProgress);
    }
  }, [order?.karaokeUrl, order?.karaokeStatus, order?.karaokeProgress, localKaraokeUrl, localKaraokeStatus, isTriggering]);

  const hasAccess = unlocked || order?.hasKaraokeAccess || order?.karaokeAddonPaid;
  const currentKaraokeStatus = localKaraokeStatus || order?.karaokeStatus;
  const currentKaraokeUrl = localKaraokeUrl || order?.karaokeUrl;
  const isGenerating = isTriggering || (currentKaraokeStatus === 'GERANDO' && !currentKaraokeUrl);

  const supportHref = linkWhatsapp(
    whatsappSuporte,
    `Olá! Preciso de ajuda com o Vídeo Karaokê do pedido ${order?.orderNumber || orderId}.`
  );

  const copiarPix = async () => {
    if (!pixInfo?.qrCode) return;
    const ok = await copiarTexto(pixInfo.qrCode);
    if (ok) {
      setPixCopied(true);
      setTimeout(() => setPixCopied(false), 3000);
    } else {
      selecionarCampo(document.getElementById('pix-copia-cola-karaoke'));
    }
  };

  const handleGeneratePix = async () => {
    if (!orderId) return;
    setPixError('');
    setLoading(true);

    if (temEscolha && arquivosFaixas[faixaEscolhida]) {
      try {
        await fetch('/api/karaoke/choose-track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId,
            trackIndex: faixaEscolhida,
            audioUrl: arquivosFaixas[faixaEscolhida],
            audioId: faixas[faixaEscolhida] || null,
          }),
        });
      } catch (e) {
        console.warn('[KaraokeAddonCard] Falha ao salvar faixa escolhida:', e?.message);
      }
    }

    const resultado = await requestPixCharge(
      { orderId, sku: 'karaoke_addon', isSecondaryPayment: true },
      { attempts: MAX_PIX_ATTEMPTS }
    );

    setLoading(false);
    if (resultado.ok) {
      setPixInfo({ qrCode: resultado.data.qrCode || '', paymentId: resultado.data.paymentId || '' });
    } else {
      setPixError(resultado.error);
    }
  };

  // Polling do pagamento PIX
  useEffect(() => {
    if (!orderId || !pixInfo.paymentId || hasAccess) return;

    setPollingTimedOut(false);
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts += 1;
      if (attempts >= PIX_POLLING_MAX_ATTEMPTS) {
        clearInterval(interval);
        setPollingTimedOut(true);
        return;
      }
      try {
        const res = await fetch(`/api/payments/status?orderId=${orderId}&paymentId=${pixInfo.paymentId}`);
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'approved' || data.status === 'PAGO' || data.status === 'PAGAMENTO_APROVADO') {
            setUnlocked(true);
            clearInterval(interval);
          }
        }
      } catch (e) {
        console.warn('[KaraokeAddonCard] Erro ao consultar status do PIX:', e?.message);
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [orderId, pixInfo.paymentId, hasAccess]);

  const consultarStatusAgora = useCallback(async () => {
    if (!orderId) return false;
    setCheckingNow(true);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const freshOrder = data?.order || data;
        if (typeof freshOrder?.karaokeProgress === 'number') {
          setLocalKaraokeProgress(freshOrder.karaokeProgress);
        }
        if (freshOrder?.karaokeUrl) {
          setLocalKaraokeUrl(freshOrder.karaokeUrl);
          setLocalKaraokeStatus('CONCLUIDO');
          setLocalKaraokeProgress(100);
          return true;
        }
        if (freshOrder?.karaokeStatus === 'ERRO') {
          setLocalKaraokeStatus('ERRO');
          setGenerationError(freshOrder.karaokeError || 'Não foi possível concluir o karaokê. Tente novamente.');
          return true;
        }
      }
    } catch (e) {
      console.warn('[KaraokeAddonCard] Falha ao verificar status do karaokê:', e?.message);
    } finally {
      setCheckingNow(false);
    }
    return false;
  }, [orderId]);

  // Disparo com feedback imediato: muda para "Gerando" no instante do clique
  const handleTriggerGeneration = useCallback(async (chosenIdx = faixaEscolhida) => {
    if (!orderId || isTriggering) return;
    setIsTriggering(true);
    setGenerationError('');
    setLocalKaraokeStatus('GERANDO');
    setLocalKaraokeProgress(5);

    try {
      const targetAudioUrl = arquivosFaixas[chosenIdx] || arquivosFaixas[faixaEscolhida] || null;
      const targetAudioId = faixas[chosenIdx] || faixas[faixaEscolhida] || null;

      const res = await fetch('/api/karaoke/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId,
          trackIndex: chosenIdx,
          audioUrl: targetAudioUrl,
          audioId: targetAudioId,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setLocalKaraokeStatus('GERANDO');
      } else {
        setLocalKaraokeStatus('ERRO');
        setGenerationError(data.error || 'Não foi possível iniciar a geração do vídeo karaokê agora.');
      }
    } catch (e) {
      setLocalKaraokeStatus('ERRO');
      setGenerationError(e?.message || 'Erro de conexão ao solicitar o karaokê. Tente novamente.');
    } finally {
      setIsTriggering(false);
    }
  }, [orderId, isTriggering, faixaEscolhida, arquivosFaixas, faixas]);

  // Polling automático enquanto estiver GERANDO
  useEffect(() => {
    if (!hasAccess || currentKaraokeUrl || currentKaraokeStatus !== 'GERANDO') return;

    let attempts = 0;
    const interval = setInterval(async () => {
      attempts += 1;
      if (attempts >= VIDEO_POLLING_MAX_ATTEMPTS) {
        clearInterval(interval);
        return;
      }
      const terminou = await consultarStatusAgora();
      if (terminou) clearInterval(interval);
    }, 4000);

    return () => clearInterval(interval);
  }, [hasAccess, currentKaraokeUrl, currentKaraokeStatus, consultarStatusAgora]);

  // 1. Não pago: oferta + PIX no padrão único
  if (!hasAccess) {
    return (
      <GenerationCard
        badge="Full HD • Com letra sincronizada"
        title="Vídeo Karaokê da sua música"
        subtitle="Instrumental sem voz com a letra acendendo no ritmo certo para cantar junto."
      >
        <GenerationPixOffer
          price="R$ 9,90"
          oldPrice="R$ 29,90"
          ctaLabel="Adicionar Vídeo Karaokê — R$ 9,90"
          description="Transformamos a sua música em um vídeo karaokê com o playback instrumental e a letra sincronizada na tela."
          features={[
            'Música sem a voz original (playback instrumental)',
            'Letra sincronizada no ritmo certo para cantar',
            'Vídeo em alta qualidade para assistir, baixar e compartilhar',
          ]}
          loading={loading}
          error={pixError}
          pixCode={pixInfo.qrCode}
          pixCopied={pixCopied}
          onCopyPix={copiarPix}
          onGeneratePix={handleGeneratePix}
          pollingTimedOut={pollingTimedOut}
          supportHref={supportHref}
          pixTextareaId="pix-copia-cola-karaoke"
        >
          <GenerationTrackPicker
            tracks={arquivosFaixas}
            selectedIndex={faixaEscolhida}
            onSelect={setFaixaEscolhida}
            disabled={loading || Boolean(pixInfo.qrCode)}
            name="karaoke-faixa-unpaid"
            label="Qual versão você quer transformar em Karaokê?"
          />
        </GenerationPixOffer>
      </GenerationCard>
    );
  }

  // 2. Pronto para assistir e baixar
  if (currentKaraokeUrl) {
    return (
      <GenerationCard
        badge="Karaokê pronto"
        badgeTone="success"
        title="Seu Vídeo Karaokê está pronto!"
        subtitle="Assista abaixo, baixe no seu aparelho ou envie pelo WhatsApp."
      >
        <div
          style={{
            borderRadius: '16px',
            overflow: 'hidden',
            background: '#110c1c',
            marginBottom: '16px',
          }}
        >
          <video
            src={currentKaraokeUrl}
            poster={order?.coverUrl || undefined}
            controls
            preload="auto"
            playsInline
            style={{ width: '100%', maxHeight: '460px', display: 'block', objectFit: 'contain' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <a
            href={currentKaraokeUrl}
            download={`karaoke_${orderId}.mp4`}
            target="_blank"
            rel="noopener noreferrer"
            style={GEN_BTN_SUCCESS}
          >
            Baixar Vídeo Karaokê (Full HD)
          </a>
          <a
            href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`Olha esse vídeo karaokê da nossa música personalizada! ${currentKaraokeUrl}`)}`}
            target="_blank"
            rel="noopener noreferrer"
            style={GEN_BTN_SECONDARY}
          >
            Compartilhar no WhatsApp
          </a>
        </div>
      </GenerationCard>
    );
  }

  // 3. Em produção (feedback imediato no clique + orientação de 5 minutos)
  if (isGenerating) {
    return (
      <GenerationCard
        badge="Em produção"
        badgeTone="progress"
        title="Seu Karaokê está sendo gerado"
        subtitle="Já recebemos o seu pedido e o nosso servidor está montando o vídeo agora."
      >
        <GenerationProgressBox
          title="Preparando seu Vídeo Karaokê…"
          description="Estamos removendo a voz, sincronizando a letra e renderizando o vídeo em Full HD."
          progress={localKaraokeProgress}
          phaseText={faseDoKaraoke(localKaraokeProgress)}
          noteTitle="Você não precisa ficar esperando nesta tela"
          noteText="A geração acontece no nosso servidor. Pode fechar ou usar o celular normalmente e voltar aqui em cerca de 5 minutos que o seu karaokê já estará pronto para baixar."
          onCheckNow={consultarStatusAgora}
          checking={checkingNow}
        />
      </GenerationCard>
    );
  }

  // 4. Liberado: escolher versão (se houver mais de uma) e gerar
  return (
    <GenerationCard
      badge="Karaokê liberado"
      badgeTone="success"
      title="Gerar seu Vídeo Karaokê"
      subtitle={
        temEscolha
          ? 'Escolha a versão da música que prefere e toque no botão para iniciar.'
          : 'Tudo pronto! Toque no botão abaixo para gerar o seu vídeo karaokê.'
      }
    >
      <GenerationTrackPicker
        tracks={arquivosFaixas}
        selectedIndex={faixaEscolhida}
        onSelect={setFaixaEscolhida}
        disabled={isTriggering}
        name="karaoke-faixa-paid"
      />

      {generationError && (
        <GenerationErrorBox
          message={generationError}
          onRetry={() => handleTriggerGeneration(faixaEscolhida)}
          supportHref={supportHref}
        />
      )}

      <button
        type="button"
        onClick={() => handleTriggerGeneration(faixaEscolhida)}
        disabled={isTriggering}
        style={GEN_BTN_PRIMARY}
      >
        {temEscolha ? `Gerar Vídeo Karaokê (Versão ${faixaEscolhida + 1})` : 'Gerar Vídeo Karaokê'}
      </button>

      <p style={{ margin: '12px 0 0', fontSize: '0.84rem', color: '#4e4653', textAlign: 'center' }}>
        A produção leva cerca de 5 minutos e acontece no nosso servidor.
      </p>
    </GenerationCard>
  );
}
