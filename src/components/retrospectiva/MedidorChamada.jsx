'use client';

import Reveal from './Reveal';

const FIGURAS = [
  { src: '/medidor/trex.webp', h: 26 },
  { src: '/medidor/baleia.webp', h: 38 },
  { src: '/medidor/lua.webp', h: 52 },
  { src: '/medidor/coracao.webp', h: 66 },
];

// Chamada para o Medidor de Amor (src/components/MedidorAmor.jsx) — bônus fixo de toda retrospectiva.
export default function MedidorChamada({ onAbrir }) {
  return (
    <section className="rt-secao">
      <Reveal>
        <button type="button" className="rt-vidro rt-medidor" onClick={onAbrir}>
          <span aria-hidden="true" className="rt-medidor-figuras">
            {FIGURAS.map((f) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={f.src}
                src={f.src}
                alt=""
                style={{
                  height: `${f.h}px`,
                  width: 'auto',
                  filter: f.src.includes('coracao')
                    ? 'drop-shadow(0 0 16px rgba(255,60,120,0.75))'
                    : 'drop-shadow(0 6px 12px rgba(0,0,0,0.6))',
                }}
              />
            ))}
          </span>
          <span className="rt-medidor-titulo">
            Vamos medir o tamanho<br /><span style={{ color: '#f9a8d4' }}>desse amor?</span>
          </span>
          <span className="rt-medidor-texto">
            Do T-Rex ao Sol, uma coisa maior que a outra, até chegar na maior de todas.
          </span>
          <span className="rt-botao rt-botao-ouro">✨ Começar a medir</span>
        </button>
      </Reveal>
    </section>
  );
}
