'use client';

import { useEffect } from 'react';

// Confirmação dentro da página, no lugar do `confirm()` do navegador (06/12/2026).
//
// Em /criar, "Não gostou da prévia? Fazer outra música do zero" usava `confirm()`: a cliente via o
// aviso, tocava em OK e nada acontecia. Navegadores embutidos em apps (TikTok, Instagram, Facebook)
// mostram esse aviso mas nem sempre devolvem a resposta para a página. Com o pop-up desenhado
// aqui, o OK é um botão da própria página e sempre funciona.
export default function ConfirmarAcao({ aberto, titulo, texto, confirmar = 'Sim, continuar', cancelar = 'Cancelar', onConfirmar, onCancelar }) {
  useEffect(() => {
    if (!aberto) return undefined;
    const aoTeclar = (e) => { if (e.key === 'Escape') onCancelar?.(); };
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', aoTeclar);
    return () => {
      document.body.style.overflow = overflowAnterior;
      window.removeEventListener('keydown', aoTeclar);
    };
  }, [aberto, onCancelar]);

  if (!aberto) return null;

  return (
    <div
      role="presentation"
      onClick={onCancelar}
      style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(26,20,30,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirmar-acao-titulo"
        aria-describedby="confirmar-acao-texto"
        onClick={(e) => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 360, background: '#fff', borderRadius: 18, padding: '24px 20px 18px', boxShadow: '0 16px 48px rgba(0,0,0,.25)', textAlign: 'center' }}
      >
        <h2 id="confirmar-acao-titulo" style={{ margin: '0 0 8px', fontSize: '1.15rem', color: '#2d2433', fontFamily: 'var(--font-family-title)' }}>{titulo}</h2>
        <p id="confirmar-acao-texto" style={{ margin: '0 0 18px', fontSize: '0.95rem', color: '#6b6276', lineHeight: 1.5, fontFamily: 'var(--font-family-body)' }}>{texto}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button
            type="button"
            onClick={onConfirmar}
            autoFocus
            style={{ background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 12, padding: '13px 16px', fontSize: '1rem', fontWeight: 700, cursor: 'pointer' }}
          >
            {confirmar}
          </button>
          <button
            type="button"
            onClick={onCancelar}
            style={{ background: 'none', color: '#6b6276', border: '1px solid #e4dde8', borderRadius: 12, padding: '12px 16px', fontSize: '0.95rem', fontWeight: 600, cursor: 'pointer' }}
          >
            {cancelar}
          </button>
        </div>
      </div>
    </div>
  );
}
