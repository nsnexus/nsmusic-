'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import Image from 'next/image';
import SortablePhotoGrid from './SortablePhotoGrid';
import { AddonCheckout, ShareLinks } from './EditorParts';
import {
  GenerationCard,
  GenerationTrackPicker,
  GenerationProgressBox,
  GenerationErrorBox,
  GEN_BTN_PRIMARY,
  GEN_BTN_SUCCESS,
  GEN_BTN_SECONDARY,
} from './GenerationShell';

function LocalPhoto({ file, index, onRemove }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const value = URL.createObjectURL(file);
    setUrl(value);
    return () => URL.revokeObjectURL(value);
  }, [file]);
  return (
    <div className="nx-photo-tile">
      {url && <Image src={url} alt={`Nova foto ${index + 1}`} width={160} height={160} unoptimized />}
      <button
        type="button"
        className="nx-photo-remove"
        aria-label={`Remover nova foto ${index + 1}`}
        onClick={onRemove}
      >
        ×
      </button>
    </div>
  );
}

// Aviso por cima da tela enquanto as fotos sobem: nada por baixo mexe até terminar.
function AvisoEnviandoFotos({ feitas, total }) {
  useEffect(() => {
    const anterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = anterior; };
  }, []);
  const pct = total ? Math.round((feitas / total) * 100) : 0;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="aviso-fotos-titulo" style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(17, 12, 28, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 380, background: '#fff', borderRadius: 20, padding: '26px 22px', textAlign: 'center', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}>
        <h2 id="aviso-fotos-titulo" style={{ margin: '0 0 6px', fontSize: '1.2rem', fontWeight: 800, color: '#29232d' }}>Carregando suas fotos</h2>
        <p role="status" style={{ margin: '0 0 16px', color: '#4e4653', fontSize: '0.95rem' }}>{feitas} de {total} {total === 1 ? 'foto enviada' : 'fotos enviadas'}</p>
        <div aria-hidden="true" style={{ height: 10, borderRadius: 999, background: '#efe7f3', overflow: 'hidden' }}>
          <div style={{ width: `${Math.max(4, pct)}%`, height: '100%', borderRadius: 999, background: 'linear-gradient(90deg, #67408b, #a855f7)', transition: 'width 0.4s ease' }} />
        </div>
        <p style={{ margin: '14px 0 0', color: '#4e4653', fontSize: '0.82rem' }}>Aguarde um instante. Quando terminar, as fotos aparecem juntas aqui.</p>
      </div>
    </div>
  );
}

// Confirmação antes de ação que muda o vídeo (toque sem querer no celular é comum).
function ConfirmarAcao({ titulo, texto, confirmar, onConfirmar, onCancelar, perigo = false }) {
  useEffect(() => {
    const anterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const esc = (e) => { if (e.key === 'Escape') onCancelar(); };
    window.addEventListener('keydown', esc);
    return () => { document.body.style.overflow = anterior; window.removeEventListener('keydown', esc); };
  }, [onCancelar]);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="confirmar-video-titulo" onClick={onCancelar} style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(17, 12, 28, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 380, background: '#fff', borderRadius: 20, padding: '24px 22px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}>
        <h2 id="confirmar-video-titulo" style={{ margin: '0 0 8px', fontSize: '1.15rem', fontWeight: 800, color: '#29232d' }}>{titulo}</h2>
        <p style={{ margin: '0 0 18px', color: '#4e4653', fontSize: '0.93rem', lineHeight: 1.5 }}>{texto}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button type="button" onClick={onConfirmar} style={{ minHeight: 48, border: 'none', borderRadius: 12, background: perigo ? '#dc2626' : '#67408b', color: '#fff', fontWeight: 800, fontSize: '0.98rem', cursor: 'pointer' }}>{confirmar}</button>
          <button type="button" onClick={onCancelar} autoFocus style={{ minHeight: 46, border: '1.5px solid #d9d0db', borderRadius: 12, background: '#fff', color: '#29232d', fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer' }}>Não, voltar</button>
        </div>
      </div>
    </div>
  );
}

function faseDoVideo(p) {
  if (p < 20) return 'Preparando suas fotos…';
  if (p < 45) return 'Organizando as fotos no ritmo da música…';
  if (p < 75) return 'Montando as transições do vídeo…';
  if (p < 96) return 'Finalizando o vídeo em alta qualidade…';
  return 'Quase pronto!';
}

function useProgressoVideo(ativo, progress, progressoSalvo) {
  const [percentual, setPercentual] = useState(5);
  const alvoRef = useRef(5);

  const lido = Number(String(progress || '').match(/(\d{1,3})\s*%/)?.[1]);
  const alvo = Number.isFinite(lido) && lido > 0 ? lido : (Number(progressoSalvo) || 0);
  if (alvo > alvoRef.current) alvoRef.current = Math.min(alvo, 99);

  useEffect(() => {
    if (!ativo) { alvoRef.current = 5; setPercentual(5); return undefined; }
    const timer = setInterval(() => {
      setPercentual((atual) => {
        const alvoAtual = alvoRef.current;
        if (atual < alvoAtual) return Math.min(alvoAtual, atual + Math.max(1, Math.round((alvoAtual - atual) / 4)));
        return atual < 95 ? Math.min(95, atual + 0.25) : atual;
      });
    }, 500);
    return () => clearInterval(timer);
  }, [ativo]);

  return Math.round(percentual);
}

export default function VideoEditor({
  order,
  orderId,
  access,
  existingPhotos,
  files,
  busy,
  progress,
  error,
  onAddPhotos,
  onRemovePhoto,
  onMovePhoto,
  onRemoveFile,
  tracks,
  selectedTrack,
  onTrack,
  onGenerate,
  onDownload,
  pix,
  pendingPix,
  pixError,
  timedOut,
  onBuy,
  onResetVideo,
  photoUpload = null,
}) {
  const enviandoFotos = Boolean(photoUpload);
  const gerandoVideo = Boolean((busy && !enviandoFotos) || order?.videoStatus === 'GERANDO');
  const percentualVideo = useProgressoVideo(gerandoVideo, progress, order?.videoProgress);
  const minPhotos = 3;
  const total = (existingPhotos?.length || 0) + (files?.length || 0);
  const ready = total >= minPhotos && total <= 20 && Boolean(tracks[0]);

  let chosenVersion = 1;
  if (order?.homenagemMusicaUrl && Array.isArray(order?.audioFiles)) {
    const idx = order.audioFiles.indexOf(order.homenagemMusicaUrl);
    if (idx >= 0) chosenVersion = idx + 1;
  } else if (typeof order?.homenagemTrackIndex === 'number') {
    chosenVersion = order.homenagemTrackIndex + 1;
  }
  const url = typeof window !== 'undefined' ? `${window.location.origin}/h/${orderId}?v=${chosenVersion}` : '';
  const podeOrdenar = Boolean(onMovePhoto) && existingPhotos.length > 1 && !busy;

  const [confirmando, setConfirmando] = useState(null); // 'refazer' | 'cancelar' | null
  const videoAtual = order?.videoUrl || '';
  const chaveRefazer = `nsm_refazer_video_${orderId || ''}`;
  const [marcaRefazer, setMarcaRefazer] = useState('');

  useEffect(() => {
    try { setMarcaRefazer(window.localStorage.getItem(chaveRefazer) || ''); } catch (e) { /* sem armazenamento */ }
  }, [chaveRefazer]);

  const setRefazendo = useCallback((ligar) => {
    const valor = ligar ? (videoAtual || '1') : '';
    setMarcaRefazer(valor);
    try {
      if (valor) window.localStorage.setItem(chaveRefazer, valor);
      else window.localStorage.removeItem(chaveRefazer);
    } catch (e) { /* sem armazenamento: vale só nesta visita */ }
  }, [chaveRefazer, videoAtual]);

  useEffect(() => {
    if (marcaRefazer && videoAtual && marcaRefazer !== '1' && marcaRefazer !== videoAtual) {
      setRefazendo(false);
    }
  }, [marcaRefazer, videoAtual, setRefazendo]);

  const refazendo = Boolean(marcaRefazer);
  const mostrarVideoPronto = Boolean(videoAtual) && !refazendo;
  const selectedTrackIndex = selectedTrack === 'v2' ? 1 : 0;

  // 1. Sem acesso: checkout padrão do add-on
  if (!access && !videoAtual) {
    return (
      <AddonCheckout
        sku="video_addon"
        title="As fotos ganham uma trilha especial."
        description="Um vídeo com as suas memórias e a música criada a partir da sua história."
        features={[
          'De 3 a 20 fotos escolhidas por você',
          'Sua música como trilha sonora',
          'Vídeo para assistir, baixar e compartilhar',
        ]}
        image="/experiencia/familia.webp"
        pix={pix}
        loading={pendingPix}
        error={pixError}
        timedOut={timedOut}
        onGenerate={onBuy}
      />
    );
  }

  // 2. Vídeo pronto: padrão único
  if (mostrarVideoPronto) {
    return (
      <GenerationCard
        badge="Vídeo pronto"
        badgeTone="success"
        title="Seu Vídeo Homenagem está pronto!"
        subtitle="Assista abaixo, baixe no seu aparelho ou compartilhe a página do presente."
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
            controls
            preload="metadata"
            playsInline
            src={order.videoUrl}
            poster={order.coverUrl || undefined}
            style={{ width: '100%', maxHeight: '480px', display: 'block', objectFit: 'contain' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '20px' }}>
          <button type="button" onClick={onDownload} style={GEN_BTN_SUCCESS}>
            Baixar meu vídeo
          </button>
          <button type="button" onClick={() => setConfirmando('refazer')} style={GEN_BTN_SECONDARY}>
            Refazer meu vídeo
          </button>
        </div>

        <div style={{ paddingTop: '16px', borderTop: '1px solid #f0eaf2' }}>
          <p style={{ margin: '0 0 10px', fontSize: '0.9rem', fontWeight: 700, color: '#29232d' }}>
            Enviar o presente
          </p>
          <ShareLinks url={url} label="vídeo especial" />
        </div>

        {confirmando === 'refazer' && (
          <ConfirmarAcao
            titulo="Refazer o vídeo?"
            texto="Você vai escolher as fotos de novo. O vídeo atual continua salvo e só é trocado quando o novo ficar pronto."
            confirmar="Sim, refazer o vídeo"
            onConfirmar={() => { setConfirmando(null); setRefazendo(true); }}
            onCancelar={() => setConfirmando(null)}
          />
        )}
      </GenerationCard>
    );
  }

  // 3. Vídeo em produção: padrão único
  if (gerandoVideo) {
    return (
      <GenerationCard
        badge="Em produção"
        badgeTone="progress"
        title="Seu Vídeo Homenagem está sendo gerado"
        subtitle="Estamos juntando suas fotos com a música para criar o vídeo."
      >
        <GenerationProgressBox
          title="Montando o seu vídeo…"
          description="As suas fotos estão sendo organizadas no ritmo da música em alta qualidade."
          progress={percentualVideo}
          phaseText={faseDoVideo(percentualVideo)}
          noteTitle="Aguarde o vídeo ficar pronto"
          noteText="Mantenha esta página aberta enquanto o vídeo termina de ser montado. Se a geração estiver no nosso servidor, você também pode voltar em cerca de 5 minutos que ele estará pronto aqui."
          onCancel={onResetVideo ? () => setConfirmando('cancelar') : null}
          cancelLabel="Demorando muito? Cancelar e tentar novamente"
        />

        {confirmando === 'cancelar' && onResetVideo && (
          <ConfirmarAcao
            perigo
            titulo="Cancelar a criação do vídeo?"
            texto="O vídeo que está sendo montado agora será interrompido e você terá que gerar de novo. Suas fotos continuam salvas."
            confirmar="Sim, cancelar"
            onConfirmar={() => { setConfirmando(null); onResetVideo(); }}
            onCancelar={() => setConfirmando(null)}
          />
        )}
      </GenerationCard>
    );
  }

  // 4. Fluxo único e simples de montagem do vídeo (1 cartão, sem múltiplas etapas confusas)
  return (
    <GenerationCard
      badge="Vídeo liberado"
      badgeTone="success"
      title="Criar seu Vídeo Homenagem"
      subtitle="Escolha de 3 a 20 fotos, confira a música e toque no botão para gerar."
    >
      {enviandoFotos && <AvisoEnviandoFotos feitas={photoUpload.feitas} total={photoUpload.total} />}

      {refazendo && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            padding: '12px 14px',
            borderRadius: '14px',
            background: '#faf6fc',
            border: '1px solid #e1d2ee',
            marginBottom: '18px',
          }}
        >
          <p style={{ margin: 0, fontSize: '0.86rem', color: '#4e4653' }}>
            Seu vídeo anterior continua salvo até o novo ficar pronto.
          </p>
          <button
            type="button"
            onClick={() => setRefazendo(false)}
            disabled={busy}
            style={{ ...GEN_BTN_SECONDARY, width: 'auto', minHeight: '38px', padding: '6px 14px', fontSize: '0.84rem' }}
          >
            Voltar ao meu vídeo
          </button>
        </div>
      )}

      {/* Bloco de Fotos */}
      <div style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '0.94rem', color: '#29232d' }}>
            Suas fotos ({total} de 20)
          </strong>
          <span style={{ fontSize: '0.82rem', fontWeight: 600, color: total >= minPhotos ? '#047857' : '#92400e' }}>
            {total === 0
              ? 'Faltam 10 para começar (mínimo 3)'
              : total < minPhotos
                ? `Adicione mais ${minPhotos - total} ${minPhotos - total === 1 ? 'foto' : 'fotos'} (mínimo 3)`
                : 'Pronto para gerar'}
          </span>
        </div>

        {podeOrdenar && (
          <p style={{ margin: '0 0 10px', fontSize: '0.82rem', color: '#4e4653' }}>
            Segure e arraste qualquer foto para mudar a ordem.
          </p>
        )}

        {total > 0 && (
          <div style={{ marginBottom: '12px' }}>
            <SortablePhotoGrid photos={existingPhotos} busy={busy} onMove={onMovePhoto} onRemove={onRemovePhoto}>
              {files.map((file, index) => (
                <LocalPhoto
                  key={`${file.name}-${file.lastModified}-${index}`}
                  file={file}
                  index={index}
                  onRemove={() => { if (!busy) onRemoveFile(index); }}
                />
              ))}
            </SortablePhotoGrid>
          </div>
        )}

        {total < 20 && (
          <label className="nx-upload-zone" style={busy ? { opacity: 0.7, pointerEvents: 'none' } : {}}>
            <strong>
              {busy
                ? (enviandoFotos ? 'Carregando suas fotos…' : 'Aguarde…')
                : (total > 0 ? 'Adicionar mais fotos' : 'Escolher fotos da galeria')}
            </strong>
            <span>Fotos da galeria em qualquer formato (mínimo 3, máximo 20)</span>
            <input
              type="file"
              aria-label="Adicionar fotos ao vídeo"
              accept="image/*"
              multiple
              onChange={onAddPhotos}
              disabled={busy}
            />
          </label>
        )}
      </div>

      {/* Escolha da versão da música (só aparece se houver mais de 1) */}
      <GenerationTrackPicker
        tracks={tracks}
        selectedIndex={selectedTrackIndex}
        onSelect={(idx) => onTrack(idx === 1 ? 'v2' : 'v1')}
        disabled={busy}
        name="video-musica"
        proxied
      />

      {error && <GenerationErrorBox message={error} />}

      {!tracks[0] && (
        <p style={{ margin: '0 0 14px', fontSize: '0.88rem', color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', padding: '12px 14px', borderRadius: '12px' }}>
          Sua música ainda está sendo preparada. Aguarde ficar pronta para gerar o vídeo.
        </p>
      )}

      <button
        type="button"
        disabled={!ready || busy}
        onClick={onGenerate}
        style={{
          ...GEN_BTN_PRIMARY,
          opacity: ready && !busy ? 1 : 0.55,
          cursor: ready && !busy ? 'pointer' : 'not-allowed',
        }}
      >
        Criar meu vídeo{total > 0 ? ` com ${total} fotos` : ''}
      </button>

      <p style={{ margin: '12px 0 0', fontSize: '0.84rem', color: '#4e4653', textAlign: 'center' }}>
        A criação leva poucos minutos. O vídeo sai com suas fotos e a música escolhida.
      </p>
    </GenerationCard>
  );
}
