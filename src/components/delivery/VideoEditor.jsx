'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import Image from 'next/image';
import SortablePhotoGrid from './SortablePhotoGrid';
import { AddonCheckout, EditorSection, ShareLinks, TrackPicker } from './EditorParts';

function LocalPhoto({ file, index, onRemove }) {
  const [url, setUrl] = useState('');
  useEffect(() => { const value = URL.createObjectURL(file); setUrl(value); return () => URL.revokeObjectURL(value); }, [file]);
  return <div className="nx-photo-tile">{url && <Image src={url} alt={`Nova foto ${index + 1}`} width={160} height={160} unoptimized />}<button type="button" className="nx-photo-remove" aria-label={`Remover nova foto ${index + 1}`} onClick={onRemove}>×</button></div>;
}

// Barra de progresso do vídeo, no mesmo estilo da tela de gravação da música (/criar).
// O percentual real vem das mensagens de progresso ("Montando seu vídeo... 35%"); entre uma
// atualização e outra a barra anda devagar sozinha (sem passar de 95%) para não parecer travada.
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
        <div aria-hidden="true" style={{ fontSize: '2rem', marginBottom: 6 }}>📸</div>
        <h2 id="aviso-fotos-titulo" style={{ margin: '0 0 6px', fontSize: '1.2rem', fontWeight: 800, color: '#2a1e2e' }}>Carregando suas fotos</h2>
        <p role="status" style={{ margin: '0 0 16px', color: '#5b4f60', fontSize: '0.95rem' }}>{feitas} de {total} {total === 1 ? 'foto enviada' : 'fotos enviadas'}</p>
        <div aria-hidden="true" style={{ height: 10, borderRadius: 999, background: '#efe7f3', overflow: 'hidden' }}>
          <div style={{ width: `${Math.max(4, pct)}%`, height: '100%', borderRadius: 999, background: 'linear-gradient(90deg, #7c3aed, #db2777)', transition: 'width 0.4s ease' }} />
        </div>
        <p style={{ margin: '14px 0 0', color: '#7d7281', fontSize: '0.82rem' }}>Não feche esta página. Quando terminar, as fotos aparecem todas de uma vez.</p>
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
        <h2 id="confirmar-video-titulo" style={{ margin: '0 0 8px', fontSize: '1.15rem', fontWeight: 800, color: '#2a1e2e' }}>{titulo}</h2>
        <p style={{ margin: '0 0 18px', color: '#5b4f60', fontSize: '0.93rem', lineHeight: 1.5 }}>{texto}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button type="button" onClick={onConfirmar} style={{ minHeight: 48, border: 'none', borderRadius: 12, background: perigo ? '#dc2626' : '#67408b', color: '#fff', fontWeight: 800, fontSize: '0.98rem', cursor: 'pointer' }}>{confirmar}</button>
          <button type="button" onClick={onCancelar} autoFocus style={{ minHeight: 46, border: '1.5px solid #d9d0db', borderRadius: 12, background: '#fff', color: '#2a1e2e', fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer' }}>Não, voltar</button>
        </div>
      </div>
    </div>
  );
}

function faseDoVideo(p) {
  if (p < 20) return '📤 Preparando suas fotos…';
  if (p < 45) return '🖼️ Organizando as fotos no ritmo da música…';
  if (p < 75) return '✨ Montando as transições e os efeitos…';
  if (p < 96) return '🎬 Finalizando o vídeo em alta qualidade…';
  return '✅ Quase pronto!';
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

export default function VideoEditor({ order, orderId, access, existingPhotos, files, busy, progress, error, onAddPhotos, onRemovePhoto, onMovePhoto, onRemoveFile, tracks, selectedTrack, onTrack, onGenerate, onDownload, pix, pendingPix, pixError, timedOut, onBuy, onResetVideo, photoUpload = null }) {
  const enviandoFotos = Boolean(photoUpload);
  // Enviar fotos não é gerar vídeo: a barra de "montando o vídeo" não aparece durante o envio.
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
  const [isGenerateVisible, setIsGenerateVisible] = useState(false);
  const podeOrdenar = Boolean(onMovePhoto) && existingPhotos.length > 1 && !busy;
  const prevFilesLength = useRef(total);
  // "Refazer meu vídeo": abre o editor de novo SEM apagar o vídeo atual do pedido. O novo só
  // substitui o antigo quando terminar de gerar; se o cliente desistir, o atual continua lá.
  // A escolha fica guardada no aparelho (com o vídeo que estava pronto): antes, ao atualizar a página
  // o cliente caía de volta no vídeo antigo e achava que o "Refazer" não tinha funcionado (04/12/2026).
  // Some sozinha quando o vídeo novo fica pronto (outro endereço) ou em "Voltar ao meu vídeo".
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
    // Vídeo novo pronto (endereço diferente do que estava quando pediu para refazer): volta ao normal.
    if (marcaRefazer && videoAtual && marcaRefazer !== '1' && marcaRefazer !== videoAtual) setRefazendo(false);
  }, [marcaRefazer, videoAtual, setRefazendo]);
  const refazendo = Boolean(marcaRefazer);
  const mostrarVideoPronto = Boolean(videoAtual) && !refazendo;

  // Auto-scroll suave após selecionar novas fotos para orientar o cliente
  useEffect(() => {
    if (total > prevFilesLength.current) {
      const timer = setTimeout(() => {
        const target = document.getElementById('video-prompt-rolar') || document.getElementById('video-secao-trilha') || document.getElementById('video-secao-gerar');
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 350);
      return () => clearTimeout(timer);
    }
    prevFilesLength.current = total;
  }, [total]);

  // Monitora se o botão final de gerar o vídeo está visível na tela
  useEffect(() => {
    const target = document.getElementById('video-secao-gerar');
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      setIsGenerateVisible(entry.isIntersecting);
    }, { threshold: 0.1 });
    observer.observe(target);
    return () => observer.disconnect();
  }, [ready, busy, mostrarVideoPronto]);

  if (!access && !videoAtual) return <AddonCheckout sku="video_addon" title="As fotos ganham uma trilha especial." description="Um vídeo com as suas memórias e a música criada a partir da sua história." features={['De 10 a 20 fotos escolhidas por você', 'Sua música como trilha sonora', 'Vídeo para assistir, baixar e compartilhar']} image="/experiencia/familia.webp" pix={pix} loading={pendingPix} error={pixError} timedOut={timedOut} onGenerate={onBuy} />;
  if (mostrarVideoPronto) return <div className="nx-editor-columns"><section className="nx-card nx-video-ready"><span className="nx-eyebrow">Seu vídeo está pronto</span><h2>Uma lembrança para ver de novo.</h2><video controls preload="metadata" playsInline src={order.videoUrl} poster={order.coverUrl || undefined} /><button type="button" className="nx-button nx-primary" onClick={onDownload}>Baixar meu vídeo</button><button type="button" className="nx-button nx-soft" onClick={() => setConfirmando('refazer')} style={{ marginTop: 10 }}>Refazer meu vídeo</button><p className="nx-helper">Guarde o arquivo no seu aparelho para enviar ou assistir quando quiser. Quer trocar as fotos, a ordem ou a versão da música? Toque em Refazer: o vídeo atual só é substituído quando o novo ficar pronto.</p></section><aside className="nx-card"><h2>Hora de entregar o presente</h2><p>Envie a página da homenagem para compartilhar a música e o vídeo.</p><ShareLinks url={url} label="vídeo especial" /></aside>{confirmando === 'refazer' ? <ConfirmarAcao titulo="Refazer o vídeo?" texto="Você vai escolher as fotos de novo. O vídeo atual continua salvo e só é trocado quando o novo ficar pronto." confirmar="Sim, refazer o vídeo" onConfirmar={() => { setConfirmando(null); setRefazendo(true); }} onCancelar={() => setConfirmando(null)} /> : null}</div>;

  return (
    <div className="nx-editor-columns">
      {confirmando === 'cancelar' && onResetVideo ? (
        <ConfirmarAcao
          perigo
          titulo="Cancelar a criação do vídeo?"
          texto="O vídeo que está sendo montado agora será interrompido e você terá que gerar de novo. Suas fotos continuam salvas."
          confirmar="Sim, cancelar"
          onConfirmar={() => { setConfirmando(null); onResetVideo(); }}
          onCancelar={() => setConfirmando(null)}
        />
      ) : null}
      {enviandoFotos ? <AvisoEnviandoFotos feitas={photoUpload.feitas} total={photoUpload.total} /> : null}
      <div className="nx-editor-stack">
        {refazendo && (
          <div className="nx-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <p style={{ margin: 0, fontSize: '0.92rem' }}>Refazendo o vídeo: escolha as fotos de novo. Seu vídeo atual continua salvo até o novo ficar pronto.</p>
            <button type="button" className="nx-button nx-soft" onClick={() => setRefazendo(false)} disabled={busy}>Voltar ao meu vídeo</button>
          </div>
        )}
        <EditorSection id="video-secao-fotos" number="01" title="Escolha as suas melhores memórias" description="Separe de 10 a 20 fotos (mínimo de 3). O vídeo segue a ordem abaixo: a foto nº 1 abre o vídeo e a última fecha.">
          <div className="nx-editor-count">
            <strong>{total} de 20 fotos</strong>
            <span>{total < 10 ? `Faltam ${10 - total} para começar` : 'Quantidade ideal para criar'}</span>
          </div>

          {podeOrdenar && (
            <p className="nx-helper" style={{ margin: '0 0 12px' }}>
              <strong>Quer mudar a ordem?</strong> Segure a foto e arraste até a posição que quiser. A ordem fica salva na hora.
            </p>
          )}

          {total > 0 && (
            <SortablePhotoGrid photos={existingPhotos} busy={busy} onMove={onMovePhoto} onRemove={onRemovePhoto}>
              {files.map((file, index) => (
                <LocalPhoto key={`${file.name}-${file.lastModified}-${index}`} file={file} index={index} onRemove={() => { if (!busy) onRemoveFile(index); }} />
              ))}
            </SortablePhotoGrid>
          )}


          {total < 20 && (
            <label className="nx-upload-zone" style={busy ? { opacity: 0.7, pointerEvents: 'none' } : {}}>
              <strong>{busy ? (enviandoFotos ? 'Carregando suas fotos…' : 'Aguarde o vídeo ficar pronto…') : (total ? 'Adicionar mais fotos' : 'Escolher fotos da galeria')}</strong>
              <span>{busy ? 'Aguarde o envio para o servidor...' : 'Fotos nítidas em qualquer formato (JPG, PNG, HEIC, etc.)'}</span>
              <input type="file" aria-label="Adicionar fotos ao vídeo" accept="image/*" multiple onChange={onAddPhotos} disabled={busy} />
            </label>
          )}

          {error && <p role="alert" className="nx-message nx-error">{error}</p>}

          {/* Destaque / Instrução após adicionar fotos */}
          {total >= minPhotos && !busy && (
            <div
              id="video-prompt-rolar"
              style={{
                marginTop: '16px',
                padding: '16px 20px',
                borderRadius: '16px',
                background: 'linear-gradient(135deg, rgba(103, 64, 139, 0.08) 0%, rgba(236, 72, 153, 0.08) 100%)',
                border: '1.5px solid rgba(103, 64, 139, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
                gap: '8px',
                boxShadow: '0 4px 16px rgba(103, 64, 139, 0.06)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#581c87', fontWeight: 700, fontSize: '1rem' }}>
                <span style={{ fontSize: '1.2rem' }}>✨</span>
                <span>Fotos prontas ({total} foto{total > 1 ? 's' : ''})!</span>
              </div>
              <p style={{ margin: 0, fontSize: '0.9rem', color: '#4b5563', lineHeight: 1.45, maxWidth: '440px' }}>
                Tudo pronto nesta etapa! Agora <strong>role para baixo</strong> para conferir a trilha sonora e clicar em <strong>&quot;Criar meu vídeo&quot;</strong>.
              </p>
              <button
                type="button"
                onClick={() => {
                  document.getElementById('video-secao-gerar')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
                className="nx-button nx-primary"
                style={{
                  marginTop: '6px',
                  padding: '11px 24px',
                  fontSize: '0.92rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  cursor: 'pointer'
                }}
              >
                <span>Continuar para Criar o Vídeo</span>
                <span style={{ fontSize: '1.2rem', lineHeight: 1 }}>↓</span>
              </button>
            </div>
          )}

          {total > 0 && total < 10 && (
            <div
              style={{
                marginTop: '14px',
                padding: '12px 16px',
                borderRadius: '12px',
                background: total >= minPhotos ? '#eff6ff' : '#fffbeb',
                border: total >= minPhotos ? '1.5px solid #bfdbfe' : '1.5px solid #fde68a',
                fontSize: '0.88rem',
                color: total >= minPhotos ? '#1e40af' : '#92400e',
                display: 'flex',
                alignItems: 'center',
                gap: '10px'
              }}
            >
              <span style={{ fontSize: '1.2rem' }}>{total >= minPhotos ? '✨' : '📸'}</span>
              <span>
                {total < minPhotos ? (
                  <>Você escolheu <strong>{total} foto(s)</strong>. Adicione mais <strong>{minPhotos - total}</strong> para atingir o mínimo de 3 e poder gerar o vídeo.</>
                ) : (
                  <>Você já tem <strong>{total} fotos</strong> (mínimo atingido!). Se quiser pode adicionar mais fotos (o ideal são 10 a 20) ou já pode <strong>criar o vídeo abaixo</strong>.</>
                )}
              </span>
            </div>
          )}
        </EditorSection>

        <EditorSection id="video-secao-trilha" number="02" title="Escolha a trilha da sua história" description="Ouça as versões e escolha a que vai acompanhar as fotos.">
          {tracks.length ? (
            <TrackPicker tracks={tracks} value={tracks[selectedTrack === 'v2' ? 1 : 0]} onChange={value => onTrack(value === tracks[1] ? 'v2' : 'v1')} busy={busy} name="video-musica" proxied />
          ) : (
            <p className="nx-message">Sua música ainda está sendo preparada. Aguarde para criar o vídeo.</p>
          )}
        </EditorSection>

        <EditorSection id="video-secao-gerar" number="03" title="Vamos juntar tudo?" description="Sua seleção de fotos e música vira um vídeo para guardar.">
          {gerandoVideo ? (
            <div className="suno-retention-box" role="status" aria-live="polite">
              <h3 style={{ margin: '0 0 6px', fontSize: '1.1rem' }}>Criando o seu vídeo… 🎬</h3>
              <div className="suno-percent-badge">{percentualVideo}%</div>
              <div className="suno-progress-track" aria-hidden="true">
                <div className="suno-progress-fill" style={{ width: `${percentualVideo}%` }} />
              </div>
              <p className="suno-phase-text">{faseDoVideo(percentualVideo)}</p>
              <div className="suno-retention-tip" style={{ textAlign: 'left' }}>
                <span style={{ fontSize: '1.5rem', flexShrink: 0 }}>⏳</span>
                <div>
                  <strong style={{ color: '#4f46e5', display: 'block', marginBottom: '3px' }}>
                    Aguarde, seu vídeo está sendo montado!
                  </strong>
                  <span>
                    O vídeo é montado no seu aparelho. Em celulares compatíveis, a geração acelerada pode terminar antes da música; em outros, leva aproximadamente a duração da faixa. Mantenha esta página aberta até concluir.
                  </span>
                </div>
              </div>
              {onResetVideo && (
                <div style={{ marginTop: '14px' }}>
                  <button
                    type="button"
                    onClick={() => setConfirmando('cancelar')}
                    style={{
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      color: '#ef4444',
                      padding: '8px 16px',
                      borderRadius: '8px',
                      fontSize: '0.84rem',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    Demorando muito? Cancelar e tentar novamente
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <p className="nx-message">Durante a geração, mantenha esta aba aberta e o aparelho desbloqueado.</p>
              <button
                type="button"
                className="nx-button nx-primary"
                disabled={!ready}
                onClick={onGenerate}
                style={ready ? {
                  boxShadow: '0 4px 18px rgba(103, 64, 139, 0.35)',
                  fontWeight: 700
                } : {}}
              >
                Criar meu vídeo{total > 0 ? ` com ${total} fotos` : ''}
              </button>
            </>
          )}
        </EditorSection>
      </div>

      <aside className="nx-editor-preview">
        <span className="nx-eyebrow">Seu filme começa aqui</span>
        <div className="nx-video-preview">
          {existingPhotos[0] ? (
            <Image src={existingPhotos[0]} alt="Primeira foto do seu vídeo" width={480} height={600} unoptimized />
          ) : (
            <Image src="/experiencia/familia.webp" alt="Imagem editorial ilustrativa de família" width={480} height={600} unoptimized />
          )}
          <div>
            <span>Um presente para</span>
            <h2>{order?.honoreeName || 'alguém especial'}</h2>
            <p>{total ? `${total} memórias com a sua música.` : 'As suas fotos vão dar vida a este presente.'}</p>
          </div>
        </div>
        <p className="nx-helper">{existingPhotos[0] ? 'Esta é a foto nº 1, a que abre o vídeo. ' : ''}Prévia ilustrativa. O vídeo final usa as fotos, na ordem escolhida, e a versão da música que você escolher.</p>
      </aside>

      {/* Barra flutuante de instrução/rolagem fixa no rodapé quando as fotos estão prontas e o botão final não está visível */}
      {ready && !busy && order?.videoStatus !== 'GERANDO' && !mostrarVideoPronto && !isGenerateVisible && (
        <div
          style={{
            position: 'fixed',
            bottom: '22px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 9999,
            width: 'calc(100% - 32px)',
            maxWidth: '460px',
            pointerEvents: 'auto'
          }}
        >
          <button
            type="button"
            onClick={() => {
              document.getElementById('video-secao-gerar')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            style={{
              width: '100%',
              padding: '13px 20px',
              borderRadius: '50px',
              background: 'linear-gradient(135deg, #7c3aed 0%, #db2777 100%)',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: '0.94rem',
              border: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              cursor: 'pointer',
              boxShadow: '0 8px 24px rgba(124, 58, 237, 0.45)'
            }}
          >
            <span>Fotos prontas! Clique ou role para baixo para gerar o vídeo</span>
            <span style={{ fontSize: '1.2rem', fontWeight: 900 }}>↓</span>
          </button>
        </div>
      )}
    </div>
  );
}
