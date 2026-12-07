'use client';

import { useEffect, useState } from 'react';

// Tela de abertura da Retrospectiva: "Fulano preparou uma surpresa para você — toque para abrir".
//
// Além do efeito de presente sendo aberto, ela resolve um problema real: celular bloqueia áudio
// automático, então antes a música só tocava se a pessoa achasse o botão. O toque aqui é o gesto
// do usuário que o navegador exige — `onAbrir` chama audio.play() dentro dele.
export default function AberturaSurpresa({ honoree, customer, coverUrl, onAbrir, onFechar }) {
  const [saindo, setSaindo] = useState(false);

  // Trava a rolagem do fundo enquanto a abertura está na tela.
  useEffect(() => {
    const anterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = anterior; };
  }, []);

  // Depois do toque, a tela some em ~0,9 s (transição em globals.css, .rt-abertura-saindo) e só
  // então sai da árvore. Timer em vez de onTransitionEnd: com "reduzir movimento" não há transição.
  useEffect(() => {
    if (!saindo) return undefined;
    const t = setTimeout(() => onFechar?.(), 900);
    return () => clearTimeout(t);
  }, [saindo, onFechar]);

  const abrir = () => {
    if (saindo) return;
    setSaindo(true);
    onAbrir?.();
  };

  return (
    <div className={`rt-abertura${saindo ? ' rt-abertura-saindo' : ''}`} role="dialog" aria-modal="true" aria-label="Abrir a retrospectiva">
      <div className="rt-ceu" aria-hidden="true" />
      <div className="rt-abertura-brilho" aria-hidden="true" />

      <button type="button" onClick={abrir} className="rt-abertura-conteudo">
        <span className="rt-abertura-foto">
          {coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={coverUrl} alt={honoree ? `Foto de ${honoree}` : 'Foto da homenagem'} />
          ) : (
            <span className="rt-abertura-coracao" aria-hidden="true">♥</span>
          )}
        </span>

        {honoree && <span className="rt-abertura-para">{honoree},</span>}
        <span className="rt-abertura-titulo">
          {customer ? (
            <>
              <strong>{customer}</strong> preparou uma surpresa para você
            </>
          ) : (
            'Alguém especial preparou uma surpresa para você'
          )}
        </span>

        <span className="rt-abertura-botao">
          <span className="rt-abertura-pulso" aria-hidden="true" />
          <span aria-hidden="true" style={{ fontSize: '1.05rem' }}>♥</span>
          Toque para abrir
        </span>
        <span className="rt-abertura-dica">Aumente o volume 🔊</span>
      </button>
    </div>
  );
}
