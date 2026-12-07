'use client';

import Reveal from './Reveal';
import { formatarMesAno, formatarDataExtenso } from '@/lib/retrospectivaTempo';

// Linha do tempo em uma coluna: fio à esquerda, cartões à direita. A versão anterior dividia a tela
// em duas colunas e, num celular de 360 px, cada foto ficava com ~160 px de largura.
export default function LinhaDoTempo({ momentos }) {
  if (!momentos?.length) return null;
  return (
    <section className="rt-secao">
      <Reveal>
        <p className="rt-eyebrow">Linha do tempo</p>
        <h2 className="rt-titulo-secao">A jornada de vocês</h2>
        <p className="rt-sub">Reviva cada momento na ordem em que aconteceu.</p>
      </Reveal>

      <ol className="rt-timeline">
        {momentos.map((m, i) => (
          <li key={`${m.data}-${m.titulo}-${i}`} className="rt-timeline-item">
            <span className="rt-timeline-ponto" aria-hidden="true">♥</span>
            <Reveal delay={60}>
              {m.data && <span className="rt-timeline-chip">{formatarMesAno(m.data)}</span>}

              {m.fotoUrl ? (
                <figure className={`rt-polaroid ${i % 2 ? 'rt-gira-dir' : 'rt-gira-esq'}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.fotoUrl} alt={m.titulo || `Momento ${i + 1}`} loading="lazy" />
                  {m.titulo && <figcaption>{m.titulo}</figcaption>}
                </figure>
              ) : (
                m.titulo && <h3 className="rt-timeline-titulo">{m.titulo}</h3>
              )}

              {m.data && <p className="rt-timeline-data">{formatarDataExtenso(m.data)}</p>}
              {m.texto && <p className="rt-timeline-texto">{m.texto}</p>}
            </Reveal>
          </li>
        ))}
      </ol>
    </section>
  );
}
