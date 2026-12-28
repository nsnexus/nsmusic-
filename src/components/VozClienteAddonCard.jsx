'use client';

import React, { useState, useEffect, useRef } from 'react';
import { requestPixCharge } from '@/lib/pixCheckout';
import PixQrCode from './PixQrCode';
import EscolhaGeneroVoz from './EscolhaGeneroVoz';
import { copiarTexto } from '@/lib/copiarTexto';
import { useWhatsappSuporte, linkWhatsapp } from '@/lib/useWhatsappSuporte';
import { converterParaWavBlob, obterDuracaoAudioSegundos } from '@/lib/audioWav';
import { pedirFrase, mensagemDeVoz, motivoDaRecusa, FraseRecusada, COMO_LER, MAX_SEGUNDOS_FRASE } from '@/lib/fraseDeVoz';

const MAX_PIX_ATTEMPTS = 3;
const PIX_POLLING_MAX_ATTEMPTS = 150; // ~10min
const MIN_AMOSTRA_SEGUNDOS = 30;

// Mensagem pronta para o cliente; outros erros viram um aviso genérico.
class AvisoVoz extends Error {}

export default function VozClienteAddonCard({ orderId, order }) {
  const whatsappSuporte = useWhatsappSuporte();
  const [pixInfo, setPixInfo] = useState({ qrCode: '', paymentId: '' });
  const [loadingPix, setLoadingPix] = useState(false);
  const [pixError, setPixError] = useState('');
  const [pixCopiado, setPixCopiado] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pollingTimedOut, setPollingTimedOut] = useState(false);

  // Estados de Voz
  const [customVoiceData, setCustomVoiceData] = useState(null);
  const [checkingVoice, setCheckingVoice] = useState(false);

  // Estados de Gravação
  const [modalAberto, setModalAberto] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [etapaGravacao, setEtapaGravacao] = useState(1); // 1 = Amostra cantada 30s+, 2 = Leitura de validação, 3 = Gerando
  const [amostraBlob, setAmostraBlob] = useState(null);
  const [duracaoAmostra, setDuracaoAmostra] = useState(null);
  const [amostraUrl, setAmostraUrl] = useState('');
  const [amostraR2Url, setAmostraR2Url] = useState('');
  const [fraseValidacao, setFraseValidacao] = useState('');
  const [phraseTaskId, setPhraseTaskId] = useState('');
  const [verificacaoBlob, setVerificacaoBlob] = useState(null);
  const [processandoVoz, setProcessandoVoz] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [erroVoz, setErroVoz] = useState('');
  // "Versão cantada por você" só quando a música do pedido saiu mesmo com a voz do cliente:
  //  - customVoiceAudioUrl: gravado quando a tarefa pedida com a voz termina (desde 21/12/2026);
  //  - pedidos antigos (sem vozGeracaoTaskId): marcados como voz e sem falha de voz (expirada).
  // Antes bastava a marcação de voz: um pedido marcado cuja geração com voz falhou (voz expirada)
  // mostrava a música antiga como se fosse com a voz do cliente (Plínio Sula, 21/12/2026).
  const [musicaGeradaUrl, setMusicaGeradaUrl] = useState(() => {
    const marcada = order?.customVoiceAudioUrl || order?.extras?.customVoiceAudioUrl;
    if (marcada) return marcada;
    const pedidoDeVoz = order?.isCustomVoice || order?.voiceType === 'minha_voz' || order?.extras?.isCustomVoice;
    const novoFluxo = order?.vozGeracaoTaskId || order?.extras?.vozGeracaoTaskId;
    const falhou = /voice|voz|expir/i.test(String(order?.sunoError || order?.extras?.sunoError || ''));
    const gerando = String(order?.productionStatus || '').toUpperCase().includes('GERANDO');
    return pedidoDeVoz && !novoFluxo && !falhou && !gerando ? (order?.audioUrl || '') : '';
  });
  const generoSalvo = order?.generoVoz || order?.extras?.generoVoz || '';
  const [generoVoz, setGeneroVoz] = useState(generoSalvo);
  const [baixandoMp3, setBaixandoMp3] = useState(false);

  const baixarMusicaVoz = async (url) => {
    if (!url || baixandoMp3) return;
    setBaixandoMp3(true);
    const nomeHonoree = (order?.honoreeName || 'Homenagem').replace(/[^\w.\- ]/g, '_');
    const nomeArquivo = `Musica_Com_Minha_Voz_${nomeHonoree}.mp3`;

    // Usa o proxy oficial com parâmetro download para forçar Content-Disposition attachment
    const proxiedUrl = url.startsWith('/api/') || url.startsWith('blob:')
      ? url
      : `/api/audio/proxy?url=${encodeURIComponent(url)}&download=${encodeURIComponent(nomeArquivo)}`;

    try {
      // 1. Tenta baixar via fetch + Blob: força o navegador a salvar diretamente em disco sem abrir player
      const res = await fetch(proxiedUrl);
      if (res.ok) {
        const blob = await res.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.setAttribute('download', nomeArquivo);
        document.body.appendChild(link);
        link.click();
        link.parentNode.removeChild(link);
        setTimeout(() => window.URL.revokeObjectURL(blobUrl), 15000);
        return;
      }
    } catch (e) {
      console.warn('[VozClienteAddonCard] Fallback de download direto:', e);
    } finally {
      setBaixandoMp3(false);
    }

    // 2. Fallback direto disparando o link do proxy com download
    try {
      const link = document.createElement('a');
      link.href = proxiedUrl;
      link.setAttribute('download', nomeArquivo);
      document.body.appendChild(link);
      link.click();
      link.parentNode.removeChild(link);
    } catch (err) {
      window.location.href = proxiedUrl;
    }
  };

  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const timerRef = useRef(null);
  const streamRef = useRef(null);
  const inicioGravacaoRef = useRef(0);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch (e) {}
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
    };
  }, []);

  const hasAccess = unlocked || order?.vozLiberada || order?.hasCustomVoiceAccess || order?.customVoiceAddonPaid || order?.extras?.customVoiceAddonPaid || order?.extras?.hasCustomVoiceAccess;
  const customerPhone = order?.customerPhone || order?.customer_phone || '';

  // Voz expirada na IA: pede o link de renovação (ler uma frase nova) e abre a página de gravação.
  const [renovandoVoz, setRenovandoVoz] = useState(false);
  const renovarVoz = async () => {
    if (renovandoVoz) return;
    setRenovandoVoz(true);
    setErroVoz('');
    try {
      const res = await fetch('/api/voice/renovar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Não deu para renovar a voz agora.');
      if (data.ativa) {
        setCustomVoiceData((v) => (v ? { ...v, expirada: false } : v));
        return;
      }
      if (data.link) window.location.href = data.link;
    } catch (e) {
      setErroVoz(e.message || 'Não deu para renovar a voz agora.');
    } finally {
      setRenovandoVoz(false);
    }
  };

  // Verifica se o cliente já possui voz cadastrada pelo telefone
  useEffect(() => {
    if (!customerPhone) return;
    setCheckingVoice(true);
    fetch(`/api/voice/check?phone=${encodeURIComponent(customerPhone)}`)
      .then(res => res.json())
      .then(data => {
        if (data.found && data.voice) {
          setCustomVoiceData(data.voice);
        }
      })
      .catch(() => {})
      .finally(() => setCheckingVoice(false));
  }, [customerPhone]);

  // Polling do pagamento PIX do Add-on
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
        const res = await fetch(`/api/payments/status?orderId=${encodeURIComponent(orderId)}&paymentId=${encodeURIComponent(pixInfo.paymentId)}&checkProvider=true`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === 'approved' || data.isPaid || data.order?.hasCustomVoiceAccess || data.order?.customVoiceAddonPaid) {
          clearInterval(interval);
          setUnlocked(true);
        }
      } catch (e) {}
    }, 4000);

    return () => clearInterval(interval);
  }, [orderId, pixInfo.paymentId, hasAccess]);

  const handleGerarPix = async () => {
    if (!orderId) return;
    setPixError('');
    setLoadingPix(true);

    const resultado = await requestPixCharge(
      { orderId, sku: 'custom_voice_addon', isSecondaryPayment: true },
      { attempts: MAX_PIX_ATTEMPTS }
    );

    setLoadingPix(false);
    if (resultado.ok) {
      // Sem copia-e-cola mas com link de checkout (contingência InfinitePay da rota): leva o
      // cliente ao link, como o checkout principal faz (delivery/PurchaseCheckout.jsx).
      if (!resultado.data.qrCode && resultado.data.checkoutUrl) {
        window.location.href = resultado.data.checkoutUrl;
        return;
      }
      if (!resultado.data.qrCode) {
        setPixError('Não foi possível gerar a chave PIX no momento. Tente novamente.');
        return;
      }
      setPixInfo({ qrCode: resultado.data.qrCode, paymentId: resultado.data.paymentId || '' });
    } else {
      setPixError(resultado.error || 'Não foi possível gerar a chave PIX no momento.');
    }
  };

  // Funções de Gravação de Áudio
  const iniciarGravacao = async () => {
    setErroVoz('');
    if (etapaGravacao === 1) {
      setAmostraBlob(null);
      setAmostraUrl('');
      setDuracaoAmostra(null);
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      audioChunksRef.current = [];
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        try {
          const rawBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
          const blob = await converterParaWavBlob(rawBlob);
          const url = URL.createObjectURL(blob);
          if (etapaGravacao === 1) {
            const duracao = (await obterDuracaoAudioSegundos(blob)) ?? (Date.now() - inicioGravacaoRef.current) / 1000;
            setDuracaoAmostra(duracao);
            setAmostraBlob(blob);
            setAmostraUrl(url);
            if (duracao < MIN_AMOSTRA_SEGUNDOS) {
              setErroVoz(`A gravação tem ${Math.floor(duracao)} segundos. Grave cantando por pelo menos ${MIN_AMOSTRA_SEGUNDOS} segundos para continuar.`);
            }
          } else if (etapaGravacao === 2) {
            setVerificacaoBlob(blob);
          }
        } finally {
          stream.getTracks().forEach(t => t.stop());
          streamRef.current = null;
        }
      };

      mediaRecorder.start(200);
      inicioGravacaoRef.current = Date.now();
      setGravando(true);
      setSegundos(0);
      timerRef.current = setInterval(() => {
        setSegundos(s => s + 1);
      }, 1000);
    } catch (err) {
      console.warn('[voz] microfone indisponível:', err?.name);
      setErroVoz('Não conseguimos usar o microfone. Permita o acesso nas configurações do navegador e tente de novo.');
    }
  };

  const pararGravacao = () => {
    if (mediaRecorderRef.current && gravando) {
      mediaRecorderRef.current.stop();
      clearInterval(timerRef.current);
      setGravando(false);
    }
  };

  // A frase é curta: para sozinha, senão a pessoa segue gravando e a Kie recusa.
  useEffect(() => {
    if (gravando && etapaGravacao === 2 && segundos >= MAX_SEGUNDOS_FRASE) pararGravacao();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gravando, etapaGravacao, segundos]);

  // A primeira etapa exige 30 segundos cantados; a frase de confirmação é outra gravação.
  const handleEnviarAmostra = async () => {
    if (!amostraBlob) return;
    if (duracaoAmostra === null || duracaoAmostra < MIN_AMOSTRA_SEGUNDOS) {
      setErroVoz(`Grave cantando por pelo menos ${MIN_AMOSTRA_SEGUNDOS} segundos antes de avançar.`);
      return;
    }
    setErroVoz('');
    setProcessandoVoz(true);
    setStatusMsg('Enviando áudio da sua voz para análise...');

    try {
      // 1. Upload da amostra no R2
      const fd = new FormData();
      const extAmostra = (amostraBlob?.type && amostraBlob.type.includes('wav')) ? 'wav' : 'webm';
      fd.append('file', amostraBlob, `amostra_voz.${extAmostra}`);
      const upRes = await fetch('/api/admin/voice/upload', { method: 'POST', body: fd });
      const upData = await upRes.json();
      if (!upRes.ok || !upData.url) throw new Error(upData.error || 'Falha no upload da amostra.');

      setAmostraR2Url(upData.url);
      setStatusMsg('Gerando frase de segurança personalizada...');

      // 2. Frase de confirmação da Kie.ai
      const { taskId, frase } = await pedirFrase(upData.url);
      setPhraseTaskId(taskId);
      setFraseValidacao(frase);
      setVerificacaoBlob(null);
      setSegundos(0);
      setEtapaGravacao(2);
    } catch (err) {
      console.warn('[voz] falha no processamento:', err?.message);
      setErroVoz(mensagemDeVoz(err));
    } finally {
      setProcessandoVoz(false);
      setStatusMsg('');
    }
  };

  // A voz venceu com a página já aberta: troca o cartão para "Renovar minha voz".
  const mostrarRenovacao = (voiceId) => {
    setModalAberto(false);
    setCustomVoiceData((v) => ({ customerName: order?.customerName || 'Cliente', ...(v || {}), voiceId, expirada: true }));
  };

  // Dispara a regeração da música com a voz e faz polling até concluir
  const iniciarGeracaoComVoz = async (targetVoiceId, optionalRecordingId = null) => {
    if (!targetVoiceId) {
      setErroVoz('Não encontramos sua voz salva. Grave uma nova amostra para continuar.');
      return;
    }
    if (!generoVoz) {
      setErroVoz('Marque se a sua voz é feminina ou masculina para continuar.');
      return;
    }
    setErroVoz('');
    setProcessandoVoz(true);
    setStatusMsg('Iniciando composição com o seu timbre de voz...');

    try {
      const genRes = await fetch('/api/admin/voice/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_song',
          orderId: order?.id || orderId,
          voiceId: targetVoiceId,
          generoVoz,
          voiceRecordingId: optionalRecordingId || customVoiceData?.voiceRecordingId || undefined,
          phraseTaskId: phraseTaskId || undefined,
          prompt: order?.lyrics || '',
          style: order?.musicStyle || 'Acoustic Pop',
          title: `${order?.honoreeName || 'Música'} (Voz de ${order?.customerName || 'Cliente'})`
        })
      });
      const gData = await genRes.json();
      if (gData.vozExpirada) {
        mostrarRenovacao(targetVoiceId);
        return;
      }
      if (!genRes.ok && [422, 424, 429].includes(genRes.status) && gData.error) throw new AvisoVoz(gData.error);
      if (!genRes.ok || !gData.taskId) {
        const errorMsg = gData.error || '';
        if (errorMsg.toLowerCase().includes('voice persona') || errorMsg.toLowerCase().includes('regenerate voice')) {
          throw new AvisoVoz('A Inteligência Artificial precisa que você regrave a sua amostra para ativar o timbre. Clique em "🔄 Gravar Novamente" e leia a frase indicada na tela.');
        }
        throw new Error(errorMsg || 'Falha ao iniciar composição na IA.');
      }

      const songTaskId = gData.taskId;
      setStatusMsg('A IA está compondo e cantando sua música com a sua voz... (leva de 1 a 2 minutos)');

      let musicaUrl = '';
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 4500));
        const pRes = await fetch(`/api/admin/voice/task?taskId=${encodeURIComponent(songTaskId)}&type=generate`);
        if (!pRes.ok) throw new Error((await pRes.json()).error || 'Não foi possível consultar a música com sua voz.');
        if (pRes.ok) {
          const poll = await pRes.json();
          if (poll.status === 'COMPLETED' && poll.tracks && poll.tracks.length > 0) {
            musicaUrl = poll.tracks[0]?.audioUrl || poll.tracks[0]?.audio_url || poll.tracks[0];
            break;
          }
          if (poll.status === 'FAILED') {
            if (/expired/i.test(poll.failMsg || '')) {
              mostrarRenovacao(targetVoiceId);
              return;
            }
            throw new Error('A IA não conseguiu concluir esta geração. Tente novamente.');
          }
        }

        // Também confere se a order foi atualizada pelo webhook
        if (i % 3 === 0 && (orderId || order?.id)) {
          try {
            const ordRes = await fetch(`/api/orders/${encodeURIComponent(order?.id || orderId)}`);
            if (ordRes.ok) {
              const ordData = await ordRes.json();
              if (ordData.order?.audioUrl && ordData.order.sunoTaskId === songTaskId) {
                musicaUrl = ordData.order.audioUrl;
                break;
              }
            }
          } catch (e) {}
        }
      }

      if (!musicaUrl) throw new AvisoVoz('A música com a sua voz ainda está sendo feita. Espere uns minutos e abra esta página de novo, sem gerar outra vez.');
      setMusicaGeradaUrl(musicaUrl);
      setEtapaGravacao(3);
    } catch (err) {
      console.warn('[voz] falha ao gerar música:', err?.message);
      setErroVoz(err instanceof AvisoVoz ? err.message : 'Não foi possível gerar a música com a sua voz agora. Tente novamente em instantes.');
    } finally {
      setProcessandoVoz(false);
      setStatusMsg('');
    }
  };

  // Envia a frase lida e finaliza a criação da voz
  const handleFinalizarCriacao = async () => {
    if (!verificacaoBlob || !phraseTaskId) return;
    if (!generoVoz) {
      setErroVoz('Marque se a sua voz é feminina ou masculina para continuar.');
      return;
    }
    setErroVoz('');
    setProcessandoVoz(true);
    setStatusMsg('Sintetizando seu timbre de voz com Inteligência Artificial...');

    try {
      // 1. Upload do áudio de validação
      const fd = new FormData();
      const extVerif = (verificacaoBlob?.type && verificacaoBlob.type.includes('wav')) ? 'wav' : 'webm';
      fd.append('file', verificacaoBlob, `validacao_voz.${extVerif}`);
      const upRes = await fetch('/api/admin/voice/upload', { method: 'POST', body: fd });
      const upData = await upRes.json();
      if (!upRes.ok || !upData.url) throw new Error(upData.error || 'Falha no upload da validação.');

      // 2. Criação do perfil de voz na Kie.ai
      const createRes = await fetch('/api/admin/voice/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_voice',
          phraseTaskId,
          voiceUrl: amostraR2Url || amostraUrl,
          verifyUrl: upData.url,
          voiceName: order?.customerName || 'Cliente'
        })
      });
      const cData = await createRes.json();
      if (!createRes.ok || !cData.taskId) {
        // 422: a Kie não quis esta leitura (ou a tarefa já foi usada). Só uma frase nova resolve.
        if (createRes.status === 422) throw new FraseRecusada(motivoDaRecusa());
        throw new Error(cData.error || 'Falha ao iniciar criação do timbre na IA.');
      }

      // 3. Polling da criação do Voice ID com detecção de falha
      setStatusMsg('Finalizando seu modelo de voz...');
      let createdVoiceId = '';
      let createdRecordId = '';
      let validationFailed = false;
      let failReason = '';

      for (let i = 0; i < 52; i++) {
        await new Promise(r => setTimeout(r, 2500));
        const pRes = await fetch(`/api/admin/voice/task?taskId=${encodeURIComponent(cData.taskId)}&type=job`);
        if (!pRes.ok) throw new Error((await pRes.json()).error || 'Não foi possível consultar a validação da voz.');
        if (pRes.ok) {
          const poll = await pRes.json();
          if (poll.state === 'fail' || poll.state === 'FAILED') {
            validationFailed = true;
            failReason = poll.failMsg || 'A gravação não coincidiu com a frase solicitada.';
            break;
          }
          if (poll.state === 'success' && (poll.voiceId || poll.personaId)) {
            createdVoiceId = poll.voiceId || poll.personaId;
            createdRecordId = poll.voiceRecordingId || '';
            break;
          }
        }
      }

      if (validationFailed) throw new FraseRecusada(motivoDaRecusa(failReason));
      if (!createdVoiceId) throw new Error('A IA está demorando para confirmar sua voz. Espere um minuto e toque no botão de novo, sem gravar outra vez.');

      // A tarefa fica "success" antes de a voz existir de verdade: espera a Kie liberar o uso.
      setStatusMsg('Confirmando sua voz...');
      for (let i = 0; i < 20; i++) {
        const vozRes = await fetch(`/api/admin/voice/task?taskId=${encodeURIComponent(createdVoiceId)}&type=voz`).catch(() => null);
        const voz = vozRes?.ok ? await vozRes.json().catch(() => ({})) : {};
        if (voz.disponivel === true) break;
        await new Promise((r) => setTimeout(r, 2500));
      }

      const finalVoiceId = createdVoiceId;

      // 4. Salva a voz no Supabase associando ao telefone do cliente
      await fetch('/api/admin/voice/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          phone: customerPhone,
          customerName: order?.customerName || 'Cliente',
          voiceId: finalVoiceId,
          generoVoz,
          voiceRecordingId: createdRecordId,
          sampleAudioUrl: amostraR2Url || upData.url,
          verifyAudioUrl: upData.url
        })
      });

      setCustomVoiceData({
        voiceId: finalVoiceId,
        voiceRecordingId: createdRecordId,
        customerName: order?.customerName || 'Cliente'
      });

      // 5. Inicia a regeração da música com a nova voz
      await iniciarGeracaoComVoz(finalVoiceId, createdRecordId);
    } catch (err) {
      console.warn('[voz] falha no processamento:', err?.message);
      if (err instanceof FraseRecusada) {
        setVerificacaoBlob(null);
        setSegundos(0);
        try {
          setStatusMsg('Preparando uma frase nova...');
          const { taskId, frase } = await pedirFrase(amostraR2Url);
          setPhraseTaskId(taskId);
          setFraseValidacao(frase);
          setErroVoz(`${err.message} Já trocamos a frase: grave esta nova. ${COMO_LER}`);
        } catch (e) {
          setEtapaGravacao(1);
          setErroVoz(`${err.message} ${mensagemDeVoz(e)}`);
        }
      } else {
        setErroVoz(mensagemDeVoz(err));
      }
    } finally {
      setProcessandoVoz(false);
      setStatusMsg('');
    }
  };

  return (
    <div style={{
      marginTop: '16px',
      padding: '24px',
      borderRadius: '20px',
      background: '#ffffff',
      border: '1.5px solid #e2e8f0',
      boxShadow: '0 4px 20px -2px rgba(0,0,0,0.05)',
      color: '#0f172a'
    }}>
      {/* Cabeçalho do Card */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '16px' }}>
        <div style={{
          width: '52px',
          height: '52px',
          borderRadius: '16px',
          background: 'linear-gradient(135deg, #f59e0b, #d97706)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '26px',
          boxShadow: '0 4px 14px rgba(245, 158, 11, 0.25)',
          color: '#ffffff'
        }}>
          🎙️
        </div>
        <div>
          <span style={{
            fontSize: '0.72rem',
            fontWeight: '700',
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            color: '#b45309',
            background: '#fef3c7',
            padding: '3px 8px',
            borderRadius: '6px'
          }}>
            Tecnologia Exclusiva de IA
          </span>
          <h3 style={{ margin: '4px 0 0', fontSize: '1.25rem', fontWeight: '800', color: '#0f172a' }}>
            Cantar com a Minha Própria Voz
          </h3>
        </div>
      </div>

      <p style={{ fontSize: '0.88rem', color: '#475569', lineHeight: 1.5, margin: '0 0 18px' }}>
        Para personalizar sua música, grave sua voz cantando por pelo menos 30 segundos, sem acompanhamento musical. A IA tentará reproduzir o seu timbre na nova versão.
      </p>

      {/* CASO JÁ TENHA ACESSO LIBERADO (PAGO) */}
      {hasAccess ? (
        <div style={{
          background: '#fef3c7',
          border: '1px solid #fde68a',
          borderRadius: '16px',
          padding: '20px',
          textAlign: 'center'
        }}>
          <div style={{ fontSize: '1.8rem', marginBottom: '8px' }}>✨</div>
          <h4 style={{ margin: '0 0 6px', fontSize: '1.15rem', color: '#92400e', fontWeight: '800' }}>
            Acesso VIP Liberado!
          </h4>

          {musicaGeradaUrl ? (
            <div style={{ marginTop: '16px' }}>
              <p style={{ fontSize: '0.9rem', color: '#92400e', marginBottom: '12px', fontWeight: '700' }}>
                🎉 Sua versão exclusiva cantada por você está pronta!
              </p>
              <audio controls src={musicaGeradaUrl} style={{ width: '100%', marginBottom: '14px' }} />
              <button
                type="button"
                onClick={() => baixarMusicaVoz(musicaGeradaUrl)}
                disabled={baixandoMp3}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  background: 'linear-gradient(135deg, #10b981, #059669)',
                  color: '#fff',
                  border: 'none',
                  padding: '12px 24px',
                  borderRadius: '12px',
                  fontWeight: '800',
                  fontSize: '0.92rem',
                  cursor: baixandoMp3 ? 'wait' : 'pointer',
                  boxShadow: '0 4px 15px rgba(16, 185, 129, 0.4)'
                }}
              >
                {baixandoMp3 ? '⏳ Baixando MP3...' : '⬇️ Baixar MP3 Cantado por Mim'}
              </button>
              {/* Feita antes de perguntarmos o tipo de voz: antes daqui não havia como refazer e a
                  cliente pagava de novo (24/12/2026). */}
              {!generoSalvo && !generoVoz && (
                <button
                  type="button"
                  onClick={() => setMusicaGeradaUrl('')}
                  style={{ display: 'block', margin: '14px auto 0', minHeight: '44px', background: 'transparent', border: 'none', color: '#92400e', textDecoration: 'underline', fontWeight: 700, fontSize: '0.88rem', cursor: 'pointer' }}
                >
                  A voz saiu trocada? Refazer sem custo
                </button>
              )}
            </div>
          ) : (
            <div>
              {customVoiceData?.expirada ? (
                <div style={{ marginBottom: '8px' }}>
                  <p style={{ fontSize: '0.9rem', color: '#92400e', marginBottom: '14px', lineHeight: 1.45 }}>
                    A sua voz salva (<strong>{customVoiceData.customerName}</strong>) expirou na IA. 😕 Pra usar de novo, é só
                    ler uma frase curta em voz alta (uns 20 segundos). Quando a voz voltar, a música deste pedido com a sua voz é feita sozinha.
                  </p>
                  {erroVoz && <p role="alert" style={{ margin: '0 0 10px', padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.9rem', lineHeight: 1.4 }}>{erroVoz}</p>}
                  <button
                    type="button"
                    onClick={renovarVoz}
                    disabled={renovandoVoz}
                    style={{ width: '100%', maxWidth: '340px', display: 'block', margin: '0 auto', background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#fff', border: 'none', padding: '14px 20px', borderRadius: '12px', fontWeight: '800', fontSize: '0.95rem', cursor: renovandoVoz ? 'not-allowed' : 'pointer' }}
                  >
                    {renovandoVoz ? '⏳ Preparando...' : '🎙️ Renovar minha voz'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setErroVoz(''); setEtapaGravacao(1); setModalAberto(true); }}
                    disabled={renovandoVoz}
                    style={{ display: 'block', margin: '10px auto 0', minHeight: '44px', background: 'transparent', border: 'none', color: '#92400e', textDecoration: 'underline', fontWeight: 700, fontSize: '0.88rem', cursor: 'pointer' }}
                  >
                    Não deu certo? Gravar a voz do zero
                  </button>
                </div>
              ) : customVoiceData ? (
                <div style={{ marginBottom: '8px' }}>
                  <p style={{ fontSize: '0.88rem', color: '#92400e', marginBottom: '14px', lineHeight: 1.4 }}>
                    Identificamos o seu timbre de voz salvo (<strong>{customVoiceData.customerName}</strong>).
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '340px', margin: '0 auto' }}>
                    {erroVoz && <p role="alert" style={{ margin: '0 0 10px', padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.9rem', lineHeight: 1.4 }}>{erroVoz}</p>}
                    <EscolhaGeneroVoz valor={generoVoz} aoEscolher={setGeneroVoz} desabilitado={processandoVoz} />
                    <button
                      type="button"
                      onClick={() => iniciarGeracaoComVoz(customVoiceData.voiceId, customVoiceData.voiceRecordingId)}
                      disabled={processandoVoz}
                      style={{
                        background: 'linear-gradient(135deg, #10b981, #059669)',
                        color: '#fff',
                        border: 'none',
                        padding: '14px 20px',
                        borderRadius: '12px',
                        fontWeight: '800',
                        fontSize: '0.95rem',
                        cursor: processandoVoz ? 'not-allowed' : 'pointer',
                        boxShadow: '0 4px 15px rgba(16, 185, 129, 0.4)'
                      }}
                    >
                      {processandoVoz ? statusMsg : '🎙️ Regerar Música com Minha Voz Salva'}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEtapaGravacao(1); setModalAberto(true); }}
                      disabled={processandoVoz}
                      style={{
                        background: 'transparent',
                        color: '#b45309',
                        border: '1.5px solid #d97706',
                        padding: '10px 18px',
                        borderRadius: '12px',
                        fontWeight: '700',
                        fontSize: '0.85rem',
                        cursor: 'pointer'
                      }}
                    >
                      🔄 Gravar Novamente / Trocar Amostra
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <p style={{ fontSize: '0.85rem', color: '#92400e', marginBottom: '16px' }}>
                    Grave pelo menos 30 segundos cantando, sem música de fundo, para a IA aprender melhor o seu timbre.
                  </p>

                  <button
                    type="button"
                    onClick={() => { setEtapaGravacao(1); setModalAberto(true); }}
                    style={{
                      background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                      color: '#000',
                      border: 'none',
                      padding: '12px 24px',
                      borderRadius: '12px',
                      fontWeight: '800',
                      fontSize: '0.95rem',
                      cursor: 'pointer',
                      boxShadow: '0 4px 15px rgba(245, 158, 11, 0.4)'
                    }}
                  >
                    🎤 Gravar Minha Voz Agora
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* CASO NÃO TENHA PAGO (OFERTA DO ADD-ON) */
        <div>
          <div style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: '8px',
            marginBottom: '16px',
            padding: '12px 16px',
            background: '#f8fafc',
            border: '1.5px solid #e2e8f0',
            borderRadius: '12px'
          }}>
            <span style={{ fontSize: '1.6rem', fontWeight: '900', color: '#0f172a' }}>R$ 14,90</span>
            <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '600' }}>taxa única de clonagem + regravação</span>
          </div>

          {pixInfo.qrCode ? (
            <div>
              {/* Antes: <PixQrCode qrCodeText=…> — prop errada (o componente lê `payload`), então o
                  QR não aparecia e, sem copia-e-cola aqui, o cliente ficava só com o preço e um
                  espaço em branco depois de gerar o PIX (07/12/2026). */}
              <p style={{ fontSize: '0.9rem', fontWeight: '700', color: '#0f172a', textAlign: 'center', margin: '0 0 10px' }}>
                Copie o código e pague no app do seu banco
              </p>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copiarTexto(pixInfo.qrCode).catch(() => false);
                  setPixCopiado(ok ? 'Código PIX copiado! Agora é só colar no app do banco.' : 'Selecione o código abaixo e copie manualmente.');
                }}
                style={{
                  width: '100%', background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#000', border: 'none',
                  padding: '14px', borderRadius: '14px', fontWeight: '800', fontSize: '1rem', cursor: 'pointer',
                  boxShadow: '0 4px 15px rgba(245, 158, 11, 0.35)', marginBottom: '10px',
                }}
              >
                📋 Copiar código PIX
              </button>
              {pixCopiado && (
                <p role="status" style={{ fontSize: '0.82rem', color: '#16a34a', fontWeight: '700', textAlign: 'center', margin: '0 0 10px' }}>{pixCopiado}</p>
              )}
              <label style={{ display: 'block', fontSize: '0.75rem', color: '#64748b', fontWeight: '600', marginBottom: '4px' }}>
                PIX Copia e Cola
                <textarea
                  readOnly
                  value={pixInfo.qrCode}
                  onFocus={(e) => e.target.select()}
                  rows={3}
                  style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '4px', padding: '10px', borderRadius: '10px', border: '1.5px solid #e2e8f0', fontSize: '0.75rem', fontFamily: 'monospace', color: '#334155', background: '#fff', resize: 'none', wordBreak: 'break-all' }}
                />
              </label>
              <details style={{ marginTop: '10px', textAlign: 'center' }}>
                <summary style={{ cursor: 'pointer', fontSize: '0.82rem', color: '#7c3aed', fontWeight: '700' }}>Mostrar QR Code</summary>
                <div style={{ marginTop: '10px' }}>
                  <PixQrCode payload={pixInfo.qrCode} size={200} label="QR Code para pagamento da Minha Voz via PIX" />
                </div>
              </details>
              <p style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '12px', textAlign: 'center' }}>
                Aguardando a confirmação do pagamento… a liberação é automática.
              </p>
              {pollingTimedOut && (
                <p style={{ fontSize: '0.8rem', color: '#fbbf24', marginTop: '10px', textAlign: 'center' }}>
                  Já pagou? Aguarde alguns instantes ou atualize a página.
                </p>
              )}
            </div>
          ) : (
            <div>
              {pixError && (
                <p style={{ color: '#ef4444', fontSize: '0.82rem', marginBottom: '10px' }}>{pixError}</p>
              )}
              <button
                type="button"
                onClick={handleGerarPix}
                disabled={loadingPix}
                style={{
                  width: '100%',
                  background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                  color: '#000',
                  border: 'none',
                  padding: '14px',
                  borderRadius: '14px',
                  fontWeight: '800',
                  fontSize: '1rem',
                  cursor: loadingPix ? 'not-allowed' : 'pointer',
                  boxShadow: '0 4px 15px rgba(245, 158, 11, 0.35)',
                  transition: 'opacity 0.2s'
                }}
              >
                {loadingPix ? 'Gerando Chave PIX...' : '✨ Quero a Música com a Minha Voz (R$ 14,90)'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* MODAL DE GRAVAÇÃO */}
      {modalAberto && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.85)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '20px'
        }}>
          <div style={{
            background: '#18181b',
            border: '1px solid #3f3f46',
            borderRadius: '24px',
            maxWidth: '480px',
            width: '100%',
            padding: '28px',
            color: '#f4f4f5',
            textAlign: 'center',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.7)'
          }}>
            <h3 style={{ margin: '0 0 10px', fontSize: '1.3rem', color: '#fbbf24' }}>
              {etapaGravacao === 1 && 'Etapa 1 de 2: Amostra de Voz'}
              {etapaGravacao === 2 && 'Etapa 2 de 2: Confirmação da Suno'}
              {etapaGravacao === 3 && 'Tudo Pronto!'}
            </h3>

            {etapaGravacao === 1 && (
              <div>
                <p style={{ fontSize: '0.85rem', color: '#a1a1aa', marginBottom: '20px' }}>
                  <strong style={{ color: '#fbbf24' }}>Cante por pelo menos 30 segundos.</strong> Escolha uma música que conheça e cante um trecho com sua voz natural, sem playback, sem outros cantores e sem efeitos. Grave em local silencioso, sem televisão, ventilador ou eco. Não basta apenas falar: a IA precisa ouvir seu jeito de cantar.
                </p>

                <div style={{ marginBottom: '20px' }}>
                  <div style={{
                    fontSize: '2rem',
                    fontWeight: '800',
                    color: gravando ? '#ef4444' : '#fbbf24',
                    marginBottom: '12px'
                  }}>
                    {segundos}s {gravando && '🔴 Gravando...'}
                    {gravando && etapaGravacao === 1 && <div style={{ fontSize: '0.78rem', color: '#fbbf24', marginTop: '6px' }}>
                      {segundos < MIN_AMOSTRA_SEGUNDOS ? `Faltam ${MIN_AMOSTRA_SEGUNDOS - segundos}s para completar o mínimo` : '✅ Tempo mínimo atingido! Pode parar a gravação.'}
                    </div>}
                  </div>

                  {!gravando ? (
                    <button
                      type="button"
                      onClick={iniciarGravacao}
                      style={{
                        background: '#3b82f6',
                        color: '#fff',
                        border: 'none',
                        padding: '12px 24px',
                        borderRadius: '12px',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                    >
                      🎙️ Iniciar Gravação
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={pararGravacao}
                      style={{
                        background: '#ef4444',
                        color: '#fff',
                        border: 'none',
                        padding: '12px 24px',
                        borderRadius: '12px',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                    >
                      ⏹️ Parar Gravação
                    </button>
                  )}
                </div>

                {amostraUrl && !gravando && (
                  <div style={{ marginBottom: '20px' }}>
                    <p style={{ fontSize: '0.8rem', color: '#a1a1aa', margin: '0 0 6px' }}>Ouça como ficou:</p>
                    <audio controls src={amostraUrl} style={{ width: '100%', marginBottom: '12px' }} />
                    <p style={{ fontSize: '0.82rem', color: duracaoAmostra !== null && duracaoAmostra >= MIN_AMOSTRA_SEGUNDOS ? '#86efac' : '#fca5a5', margin: '0 0 10px' }}>
                      {duracaoAmostra !== null ? `${Math.floor(duracaoAmostra)} segundos gravados · ` : 'Analisando duração · '}
                      {duracaoAmostra !== null && duracaoAmostra >= MIN_AMOSTRA_SEGUNDOS ? '✅ Pronta para validar' : 'É preciso gravar pelo menos 30 segundos cantando'}
                    </p>
                    {erroVoz && <p role="alert" style={{ margin: '0 0 10px', padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.9rem', lineHeight: 1.4 }}>{erroVoz}</p>}
                    <button
                      type="button"
                      onClick={handleEnviarAmostra}
                      disabled={processandoVoz || duracaoAmostra === null || duracaoAmostra < MIN_AMOSTRA_SEGUNDOS}
                      style={{
                        width: '100%',
                        background: '#10b981',
                        color: '#fff',
                        border: 'none',
                        padding: '12px',
                        borderRadius: '12px',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                    >
                      {processandoVoz ? statusMsg : 'Avançar para Etapa 2 ➡️'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {etapaGravacao === 2 && (
              <div>
                <p style={{ fontSize: '0.88rem', color: '#fef08a', marginBottom: '14px', lineHeight: 1.5, background: 'rgba(234, 179, 8, 0.1)', padding: '10px 14px', borderRadius: '10px', border: '1px solid rgba(234, 179, 8, 0.3)' }}>
                  ⚠️ <strong>Passo Obrigatório de Validação:</strong> Para a IA ativar o seu modelo vocal, leia <u>exatamente a frase abaixo em voz alta</u>, uma vez só, falando normal. <strong>Não cante aqui</strong> e pare a gravação quando terminar:
                </p>

                <div style={{
                  background: '#27272a',
                  padding: '16px',
                  borderRadius: '12px',
                  fontStyle: 'italic',
                  color: '#fbbf24',
                  fontSize: '0.95rem',
                  marginBottom: '20px',
                  border: '1px solid #3f3f46'
                }}>
                  &ldquo;{fraseValidacao}&rdquo;
                </div>

                <div style={{ marginBottom: '20px' }}>
                  <div style={{ fontSize: '1.8rem', fontWeight: '800', color: gravando ? '#ef4444' : '#fbbf24', marginBottom: '10px' }}>
                    {segundos}s {gravando && '🔴 Gravando...'}
                  </div>

                  {!gravando ? (
                    <button
                      type="button"
                      onClick={iniciarGravacao}
                      disabled={processandoVoz}
                      style={{
                        background: '#3b82f6',
                        color: '#fff',
                        border: 'none',
                        padding: '12px 24px',
                        borderRadius: '12px',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                    >
                      🎙️ Gravar Frase
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={pararGravacao}
                      style={{
                        background: '#ef4444',
                        color: '#fff',
                        border: 'none',
                        padding: '12px 24px',
                        borderRadius: '12px',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                    >
                      ⏹️ Parar Gravação
                    </button>
                  )}
                </div>

                {/* Depois de uma recusa não há gravação ainda: o aviso precisa aparecer mesmo assim. */}
                {!verificacaoBlob && !gravando && (processandoVoz ? statusMsg : erroVoz) && <p role={processandoVoz ? 'status' : 'alert'} style={{ margin: '0 0 10px', padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.9rem', lineHeight: 1.4 }}>{processandoVoz ? statusMsg : erroVoz}</p>}
                {verificacaoBlob && !gravando && (
<>
                  <EscolhaGeneroVoz valor={generoVoz} aoEscolher={setGeneroVoz} escuro desabilitado={processandoVoz} />
                  {erroVoz && <p role="alert" style={{ margin: '0 0 10px', padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.9rem', lineHeight: 1.4 }}>{erroVoz}</p>}
                    <button
                    type="button"
                    onClick={handleFinalizarCriacao}
                    disabled={processandoVoz}
                    style={{
                      width: '100%',
                      background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                      color: '#000',
                      border: 'none',
                      padding: '14px',
                      borderRadius: '12px',
                      fontWeight: '800',
                      fontSize: '1rem',
                      cursor: 'pointer'
                    }}
                  >
                    {processandoVoz ? statusMsg : '🚀 Treinar Voz e Gerar Música'}
                  </button>
</>
                )}
              </div>
            )}

            {etapaGravacao === 3 && (
              <div>
                <p style={{ color: '#10b981', fontWeight: '700', fontSize: '1.1rem', marginBottom: '16px' }}>
                  🎉 Música cantada por você gerada com sucesso!
                </p>
                <button
                  type="button"
                  onClick={() => setModalAberto(false)}
                  style={{
                    background: '#3f3f46',
                    color: '#fff',
                    border: 'none',
                    padding: '10px 24px',
                    borderRadius: '10px',
                    cursor: 'pointer'
                  }}
                >
                  Fechar e Ouvir
                </button>
              </div>
            )}

            {!processandoVoz && (
              <button
                type="button"
                onClick={() => setModalAberto(false)}
                style={{
                  background: 'transparent',
                  color: '#71717a',
                  border: 'none',
                  marginTop: '16px',
                  fontSize: '0.85rem',
                  cursor: 'pointer'
                }}
              >
                Cancelar
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
