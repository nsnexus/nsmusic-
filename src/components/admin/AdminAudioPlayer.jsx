'use client';

import React, { useEffect, useRef, useState } from 'react';
import { buildAudioProxySrc } from '@/lib/audioProxy';

// Player do painel admin que deixa ADIANTAR a música (pedido 16/12/2026: "não consigo adiantar a
// música nesse player e uso muito ele pra ver se a pronúncia ficou correta").
//
// Por que o <audio> comum não adiantava: faixa recém-gerada ainda está na CDN da Kie, e cada pulo
// para um trecho ainda não carregado vira um pedido novo (Range) ao /api/audio/proxy, que baixa o
// arquivo INTEIRO da Kie de novo antes de responder. Leva vários segundos ou estoura o tempo — o
// navegador desiste e a barra volta para onde estava.
//
// Aqui o arquivo é baixado UMA vez (pelo mesmo proxy) e tocado da memória do navegador (blob):
// com o arquivo todo local, qualquer ponto da barra responde na hora. Enquanto o download não
// termina o player já toca pelo proxy, como antes; quando termina, troca a fonte mantendo o tempo
// e o play/pause. Se o download falhar, continua no proxy (comportamento antigo).
//
// eager: baixa assim que aparece na tela (versões recém-geradas, que são poucas). Sem eager, só
// baixa quando o admin dá play ou tenta adiantar (histórico, que pode ter muitas versões).
export default function AdminAudioPlayer({ url, eager = false, style }) {
  const audioRef = useRef(null);
  const blobUrlRef = useRef('');
  const startedRef = useRef(false);
  const [blobSrc, setBlobSrc] = useState('');
  const [loading, setLoading] = useState(false);

  const proxySrc = buildAudioProxySrc(url);
  const srcAtualRef = useRef(proxySrc);
  srcAtualRef.current = proxySrc;

  useEffect(() => {
    // Faixa trocada: descarta o arquivo anterior.
    startedRef.current = false;
    setBlobSrc('');
    setLoading(false);
    return () => {
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = '';
    };
  }, [proxySrc]);

  const baixarInteiro = () => {
    if (startedRef.current || !proxySrc) return;
    startedRef.current = true;
    setLoading(true);
    const alvo = proxySrc;
    fetch(alvo)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        if (!blob || blob.size === 0) throw new Error('arquivo vazio');
        if (alvo !== srcAtualRef.current) return; // faixa mudou no meio do download
        const objectUrl = URL.createObjectURL(blob);
        blobUrlRef.current = objectUrl;
        setBlobSrc(objectUrl);
      })
      .catch((err) => {
        console.warn('[AdminAudioPlayer] Não deu para baixar o áudio inteiro, segue pelo proxy:', err?.message);
        startedRef.current = false;
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (eager) baixarInteiro();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eager, proxySrc]);

  // Troca proxy → blob sem perder o ponto da música nem o play.
  const pendenteRef = useRef(null);
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !blobSrc || el.src === blobSrc) return;
    pendenteRef.current = { tempo: el.currentTime || 0, tocando: !el.paused };
    el.src = blobSrc;
    el.load();
  }, [blobSrc]);

  const aoCarregarDados = () => {
    const el = audioRef.current;
    const pendente = pendenteRef.current;
    if (!el || !pendente) return;
    pendenteRef.current = null;
    if (pendente.tempo > 0) el.currentTime = pendente.tempo;
    if (pendente.tocando) el.play().catch(() => {});
  };

  const pular = (segundos) => {
    const el = audioRef.current;
    if (!el) return;
    baixarInteiro();
    const dur = Number.isFinite(el.duration) ? el.duration : Infinity;
    el.currentTime = Math.max(0, Math.min(dur, (el.currentTime || 0) + segundos));
  };

  if (!proxySrc) return null;

  const botao = {
    fontSize: '0.75rem', padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1',
    background: '#fff', color: '#0f172a', fontWeight: 700, cursor: 'pointer',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0, maxWidth: '100%' }}>
      <audio
        ref={audioRef}
        src={proxySrc}
        controls
        preload="none"
        onPlay={baixarInteiro}
        onSeeking={baixarInteiro}
        onLoadedData={aoCarregarDados}
        style={{ width: '100%', maxWidth: '100%', height: '36px', boxSizing: 'border-box', ...style }}
      />
      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={botao} onClick={() => pular(-5)}>⏪ 5s</button>
        <button type="button" style={botao} onClick={() => pular(5)}>5s ⏩</button>
        <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
          {blobSrc ? 'Pode adiantar à vontade' : loading ? 'Carregando a música inteira para poder adiantar…' : ''}
        </span>
      </div>
    </div>
  );
}
