'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, X } from 'lucide-react';

// "Assistir exemplo" no cartão da Retrospectiva (pedido do dono, 27/12/2026): abre o vídeo por cima
// da página, sem escolher o pacote nem gerar Pix. O vídeo só é baixado depois do toque.

function Janela({ onFechar }) {
  const fecharRef = useRef(null);

  useEffect(() => {
    const anterior = document.activeElement;
    const rolagem = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // A prévia da música não pode tocar junto com o vídeo.
    document.querySelectorAll('audio').forEach((a) => a.pause());
    fecharRef.current?.focus();
    const tecla = (e) => { if (e.key === 'Escape') onFechar(); };
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('keydown', tecla);
      document.body.style.overflow = rolagem;
      anterior?.focus?.();
    };
  }, [onFechar]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Exemplo de retrospectiva"
      onClick={onFechar}
      style={{ position: 'fixed', inset: 0, zIndex: 100000, background: 'rgba(15, 5, 30, 0.88)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '10px', padding: '12px', boxSizing: 'border-box' }}
    >
      <div onClick={(e) => e.stopPropagation()} style={{ position: 'relative', maxWidth: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
        <button
          ref={fecharRef}
          type="button"
          onClick={onFechar}
          aria-label="Fechar exemplo"
          style={{ position: 'absolute', top: '8px', right: '8px', zIndex: 1, width: '44px', height: '44px', borderRadius: '50%', border: 'none', background: 'rgba(0, 0, 0, 0.6)', color: '#fff', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
        >
          <X size={22} aria-hidden="true" />
        </button>
        <video
          src="/exemplos/retrospectiva.mp4"
          poster="/exemplos/retrospectiva.webp"
          controls
          autoPlay
          playsInline
          preload="auto"
          style={{ display: 'block', maxWidth: '100%', height: 'min(78vh, 780px)', aspectRatio: '9 / 16', objectFit: 'contain', borderRadius: '18px', background: '#1a0730' }}
        />
        <button
          type="button"
          onClick={onFechar}
          style={{ minHeight: '46px', padding: '10px 22px', borderRadius: '999px', border: 'none', background: '#fff', color: '#4c1d95', font: 'inherit', fontWeight: 800, fontSize: '0.95rem', cursor: 'pointer' }}
        >
          Voltar para os pacotes
        </button>
      </div>
    </div>
  );
}

export default function ExemploRetrospectiva() {
  const [aberto, setAberto] = useState(false);
  const [fechar] = useState(() => () => setAberto(false));
  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        aria-haspopup="dialog"
        style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', minHeight: '40px', padding: '6px 16px', borderRadius: '10px', border: '1.5px solid #7c3aed', background: '#f3e8ff', color: '#4c1d95', font: 'inherit', fontSize: '0.8rem', fontWeight: 800, cursor: 'pointer' }}
      >
        <span aria-hidden="true" style={{ width: '20px', height: '20px', borderRadius: '50%', background: '#7c3aed', color: '#fff', display: 'grid', placeItems: 'center' }}>
          <Play size={11} fill="currentColor" />
        </span>
        Assistir exemplo
      </button>
      {aberto && createPortal(<Janela onFechar={fechar} />, document.body)}
    </>
  );
}
