'use client';

import Reveal from './Reveal';

// Álbum em mosaico (duas colunas no celular, três no computador), cada foto em moldura Polaroid no
// formato original — sem corte. A legenda fixa "nós dois" saiu: ficava errada quando a homenagem é
// para mãe, avó ou amigo, e repetida em todas as fotos.
export default function AlbumFotos({ fotos, onAbrirReels }) {
  if (!fotos?.length) return null;
  return (
    <section className="rt-secao">
      <Reveal>
        <p className="rt-eyebrow">Álbum</p>
        <h2 className="rt-titulo-secao">Nossas fotos</h2>
        <p className="rt-sub">Os cliques que guardam os melhores momentos.</p>
        <div style={{ textAlign: 'center', margin: '6px 0 26px' }}>
          <button type="button" className="rt-botao rt-botao-rosa" onClick={() => onAbrirReels(0)}>
            <span aria-hidden="true">▶</span> Assistir como Stories
          </button>
        </div>
      </Reveal>

      <div className="rt-album">
        {fotos.map((url, i) => (
          <Reveal key={`${url}-${i}`} delay={(i % 3) * 80} className="rt-album-item">
            <button
              type="button"
              className={`rt-polaroid rt-polaroid-album ${['rt-gira-esq', 'rt-gira-dir', 'rt-gira-leve'][i % 3]}`}
              onClick={() => onAbrirReels(i)}
              aria-label={`Ver foto ${i + 1} em tela cheia`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`Foto ${i + 1}`} loading="lazy" />
              <span className="rt-polaroid-coracao" aria-hidden="true">♥</span>
            </button>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
