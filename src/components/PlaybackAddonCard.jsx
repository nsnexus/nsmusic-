'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { playbackTravado } from '@/lib/playbackVps';
import { requestPixCharge } from '@/lib/pixCheckout';
import { buildAudioProxySrc } from '@/lib/audioProxy';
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
const PIX_POLLING_MAX_ATTEMPTS = 150; // ~10min a cada 4s
const AUDIO_POLLING_MAX_ATTEMPTS = 75; // ~5min a cada 4s

export default function PlaybackAddonCard({ orderId, order }) {
  const whatsappSuporte = useWhatsappSuporte();
  const [pixInfo, setPixInfo] = useState({ qrCode: '', paymentId: '' });
  const [loading, setLoading] = useState(false);
  const [pixError, setPixError] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pollingTimedOut, setPollingTimedOut] = useState(false);
  const [pixCopied, setPixCopied] = useState(false);

  const [localPlaybackStatus, setLocalPlaybackStatus] = useState(order?.playbackStatus || null);
  const [localPlaybackUrl, setLocalPlaybackUrl] = useState(order?.playbackUrl || null);
  const [localVocalUrl, setLocalVocalUrl] = useState(order?.extras?.vocalUrl || order?.vocalUrl || null);
  const [isTriggering, setIsTriggering] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [generationError, setGenerationError] = useState(order?.playbackError || '');
  const [separacaoTravada, setSeparacaoTravada] = useState(false);
  const retentativaAutomatica = useRef(false);

  const faixas = useMemo(() => (Array.isArray(order?.audioIds) ? order.audioIds : []), [order?.audioIds]);
  const arquivosFaixas = useMemo(() => {
    if (!Array.isArray(order?.audioFiles)) return order?.audioUrl ? [order.audioUrl] : [];
    return order.audioFiles.map((f) => (typeof f === 'string' ? f : f?.url)).filter(Boolean);
  }, [order?.audioFiles, order?.audioUrl]);
  const totalFaixas = Math.max(faixas.length, arquivosFaixas.length);
  const temEscolha = totalFaixas > 1;

  const [faixaEscolhida, setFaixaEscolhida] = useState(() => {
    if (order?.playbackChosenAudioId && Array.isArray(order?.audioIds)) {
      const idx = order.audioIds.indexOf(order.playbackChosenAudioId);
      if (idx !== -1) return idx;
    }
    return 0;
  });

  useEffect(() => {
    if (order?.playbackUrl && order.playbackUrl !== localPlaybackUrl) {
      setLocalPlaybackUrl(order.playbackUrl);
    }
    if (order?.playbackStatus && order.playbackStatus !== localPlaybackStatus && !isTriggering) {
      setLocalPlaybackStatus(order.playbackStatus);
    }
  }, [order?.playbackUrl, order?.playbackStatus, localPlaybackUrl, localPlaybackStatus, isTriggering]);

  const hasAccess = unlocked || order?.hasPlaybackAccess || order?.playbackAddonPaid;
  const identificacao = order?.orderNumber || orderId;
  const currentPlaybackStatus = localPlaybackStatus || order?.playbackStatus;
  const currentPlaybackUrl = localPlaybackUrl || order?.playbackUrl;
  const currentVocalUrl = localVocalUrl || order?.extras?.vocalUrl || order?.vocalUrl;

  const supportHref = linkWhatsapp(
    whatsappSuporte,
    `Olá! Preciso de ajuda com o Playback do pedido ${identificacao}.`
  );

  const copiarPix = async () => {
    if (!pixInfo?.qrCode) return;
    const ok = await copiarTexto(pixInfo.qrCode);
    if (ok) {
      setPixCopied(true);
      setTimeout(() => setPixCopied(false), 3000);
    } else {
      selecionarCampo(document.getElementById('pix-copia-cola-playback'));
    }
  };

  const handleGeneratePix = async () => {
    if (!orderId) return;
    setPixError('');
    setLoading(true);

    if (temEscolha && faixas[faixaEscolhida]) {
      try {
        await fetch('/api/playback/choose-track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId, audioId: faixas[faixaEscolhida] }),
        });
      } catch (e) {
        console.warn('[PlaybackAddonCard] Falha ao salvar faixa escolhida:', e?.message);
      }
    }

    const resultado = await requestPixCharge(
      { orderId, sku: 'playback_addon', isSecondaryPayment: true },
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
        console.warn('[PlaybackAddonCard] Erro ao consultar status do PIX:', e?.message);
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [orderId, pixInfo.paymentId, hasAccess]);

  // Disparo com feedback imediato
  const triggerAiSeparation = useCallback(async (chosenIdx = faixaEscolhida) => {
    if (!orderId || isTriggering) return;
    setIsTriggering(true);
    setGenerationError('');
    setSeparacaoTravada(false);
    setLocalPlaybackStatus('GERANDO');

    try {
      const targetAudioId =
        faixas[chosenIdx] ||
        (temEscolha && faixas[faixaEscolhida] ? faixas[faixaEscolhida] : (order?.playbackChosenAudioId || null));
      const targetAudioUrl = arquivosFaixas[chosenIdx] || arquivosFaixas[faixaEscolhida] || null;

      const res = await fetch('/api/playback/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId,
          audioId: targetAudioId,
          audioUrl: targetAudioUrl,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.alreadyReady && data.playbackUrl) {
          setLocalPlaybackUrl(data.playbackUrl);
          setLocalPlaybackStatus('READY');
        } else {
          setLocalPlaybackStatus('GERANDO');
        }
      } else {
        setLocalPlaybackStatus('FAILED');
        setGenerationError(data?.error || 'Não foi possível iniciar a separação vocal agora.');
      }
    } catch (err) {
      console.warn('[PlaybackAddonCard] Erro ao disparar separação vocal:', err?.message);
      setLocalPlaybackStatus('FAILED');
      setGenerationError('Falha na comunicação com o servidor. Tente novamente.');
    } finally {
      setIsTriggering(false);
    }
  }, [orderId, isTriggering, temEscolha, faixas, faixaEscolhida, arquivosFaixas, order?.playbackChosenAudioId]);

  const consultarStatusAgora = useCallback(async () => {
    if (!orderId) return 'idle';
    setCheckingNow(true);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const freshOrder = data?.order || data;
        if (freshOrder?.playbackStatus === 'READY' && freshOrder?.playbackUrl) {
          setLocalPlaybackUrl(freshOrder.playbackUrl);
          setLocalVocalUrl(freshOrder.extras?.vocalUrl || freshOrder.vocalUrl || null);
          setLocalPlaybackStatus('READY');
          return 'done';
        }
        if (freshOrder?.playbackStatus === 'FAILED') {
          setLocalPlaybackStatus('FAILED');
          setGenerationError(freshOrder.playbackError || 'Não foi possível processar o áudio. Tente novamente.');
          return 'done';
        }
        if (playbackTravado(freshOrder)) {
          return 'stuck';
        }
      }
    } catch (err) {
      console.warn('[PlaybackAddonCard] Polling do áudio falhou:', err?.message);
    } finally {
      setCheckingNow(false);
    }
    return 'pending';
  }, [orderId]);

  // Polling enquanto estiver GERANDO
  useEffect(() => {
    if (!hasAccess || currentPlaybackStatus !== 'GERANDO' || (currentPlaybackStatus === 'READY' && currentPlaybackUrl)) {
      return;
    }

    let attempts = 0;
    const travou = () => {
      clearInterval(interval);
      if (!retentativaAutomatica.current) {
        retentativaAutomatica.current = true;
        triggerAiSeparation(faixaEscolhida);
      } else {
        setSeparacaoTravada(true);
      }
    };

    const interval = setInterval(async () => {
      attempts += 1;
      if (attempts >= AUDIO_POLLING_MAX_ATTEMPTS) {
        travou();
        return;
      }
      const estado = await consultarStatusAgora();
      if (estado === 'done') clearInterval(interval);
      else if (estado === 'stuck') travou();
    }, 4000);

    return () => clearInterval(interval);
  }, [hasAccess, currentPlaybackStatus, currentPlaybackUrl, consultarStatusAgora, triggerAiSeparation, faixaEscolhida]);

  // 1. Não pago: oferta + PIX no padrão único
  if (!hasAccess) {
    return (
      <GenerationCard
        badge="Áudio instrumental"
        title="Playback da sua música"
        subtitle="A melodia completa sem a voz original, pronta para cantar ou usar como trilha."
      >
        <GenerationPixOffer
          price="R$ 4,99"
          ctaLabel="Adicionar Playback — R$ 4,99"
          description="Separamos a voz do arranjo instrumental em estúdio para você cantar junto ou usar a base da música onde quiser."
          features={[
            'Playback instrumental completo em MP3',
            'Bônus: faixa vocal isolada (acapella)',
            'Download liberado para ouvir e compartilhar',
          ]}
          loading={loading}
          error={pixError}
          pixCode={pixInfo.qrCode}
          pixCopied={pixCopied}
          onCopyPix={copiarPix}
          onGeneratePix={handleGeneratePix}
          pollingTimedOut={pollingTimedOut}
          supportHref={supportHref}
          pixTextareaId="pix-copia-cola-playback"
        >
          <GenerationTrackPicker
            tracks={arquivosFaixas}
            selectedIndex={faixaEscolhida}
            onSelect={setFaixaEscolhida}
            disabled={loading || Boolean(pixInfo.qrCode)}
            name="playback-faixa-unpaid"
            label="Qual versão você quer transformar em Playback?"
          />
        </GenerationPixOffer>
      </GenerationCard>
    );
  }

  // 2. Pronto
  if ((currentPlaybackStatus === 'READY' || order?.playbackStatus === 'READY') && currentPlaybackUrl) {
    return (
      <GenerationCard
        badge="Playback pronto"
        badgeTone="success"
        title="Seu Playback Instrumental está pronto!"
        subtitle="Áudio sem a voz original, pronto para você cantar junto ou usar como trilha."
      >
        <audio
          controls
          src={buildAudioProxySrc(currentPlaybackUrl)}
          style={{ width: '100%', marginBottom: '16px', display: 'block' }}
        />

        <a
          href={`/api/audio/proxy?url=${encodeURIComponent(currentPlaybackUrl)}&download=${encodeURIComponent(`playback-${identificacao}.mp3`)}`}
          download={`playback-${identificacao}.mp3`}
          style={GEN_BTN_SUCCESS}
        >
          Baixar Playback (Instrumental)
        </a>

        {currentVocalUrl && (
          <div style={{ marginTop: '20px', paddingTop: '18px', borderTop: '1px solid #f0eaf2' }}>
            <p style={{ margin: '0 0 10px', fontSize: '0.92rem', fontWeight: 700, color: '#29232d' }}>
              Faixa Vocal Isolada (Bônus)
            </p>
            <audio
              controls
              src={buildAudioProxySrc(currentVocalUrl)}
              style={{ width: '100%', marginBottom: '12px', display: 'block' }}
            />
            <a
              href={`/api/audio/proxy?url=${encodeURIComponent(currentVocalUrl)}&download=${encodeURIComponent(`vocal-${identificacao}.mp3`)}`}
              download={`vocal-${identificacao}.mp3`}
              style={GEN_BTN_SECONDARY}
            >
              Baixar Faixa Vocal
            </a>
          </div>
        )}
      </GenerationCard>
    );
  }

  // 3a. Travado
  if (currentPlaybackStatus === 'GERANDO' && separacaoTravada && !isTriggering) {
    return (
      <GenerationCard
        badge="Atenção"
        badgeTone="error"
        title="A separação demorou mais que o normal"
        subtitle="Seu pagamento está garantido. Toque abaixo para gerar novamente."
      >
        <GenerationErrorBox
          message="O servidor demorou para responder. Você pode tentar novamente agora sem pagar nada a mais."
          onRetry={() => triggerAiSeparation(faixaEscolhida)}
          retryLabel="Gerar Playback novamente"
          supportHref={supportHref}
        />
      </GenerationCard>
    );
  }

  // 3b. Gerando
  if (currentPlaybackStatus === 'GERANDO' || isTriggering) {
    return (
      <GenerationCard
        badge="Em produção"
        badgeTone="progress"
        title="Seu Playback está sendo gerado"
        subtitle="Já recebemos o seu pedido e estamos separando a voz dos instrumentos."
      >
        <GenerationProgressBox
          title="Separando voz e instrumentos…"
          description="Nosso servidor está isolando o arranjo instrumental da sua música em alta qualidade."
          noteTitle="Você não precisa ficar esperando nesta tela"
          noteText="O processamento acontece no nosso servidor. Pode sair e voltar aqui em cerca de 5 minutos que o seu playback já estará pronto para baixar."
          onCheckNow={consultarStatusAgora}
          checking={checkingNow}
        />
      </GenerationCard>
    );
  }

  // 4. Liberado: escolher versão e gerar
  return (
    <GenerationCard
      badge="Playback liberado"
      badgeTone="success"
      title="Gerar seu Playback Instrumental"
      subtitle={
        temEscolha
          ? 'Escolha a versão da música que prefere e toque no botão para iniciar.'
          : 'Tudo pronto! Toque no botão abaixo para separar a voz e gerar o playback.'
      }
    >
      <GenerationTrackPicker
        tracks={arquivosFaixas}
        selectedIndex={faixaEscolhida}
        onSelect={setFaixaEscolhida}
        disabled={isTriggering}
        name="playback-faixa-paid"
      />

      {generationError && (
        <GenerationErrorBox
          message={generationError}
          onRetry={() => triggerAiSeparation(faixaEscolhida)}
          supportHref={supportHref}
        />
      )}

      <button
        type="button"
        onClick={() => triggerAiSeparation(faixaEscolhida)}
        disabled={isTriggering}
        style={GEN_BTN_PRIMARY}
      >
        {temEscolha ? `Gerar Playback (Versão ${faixaEscolhida + 1})` : 'Gerar Playback Instrumental'}
      </button>

      <p style={{ margin: '12px 0 0', fontSize: '0.84rem', color: '#4e4653', textAlign: 'center' }}>
        A separação leva cerca de 2 a 5 minutos e acontece no nosso servidor.
      </p>
    </GenerationCard>
  );
}
