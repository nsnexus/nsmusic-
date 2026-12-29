'use client';

import { useEffect, useState } from 'react';
import { LINK_CORUJA_LULU } from '@/lib/ofertaLivroInfantil';

// Miolo do pop-up da Coruja Lulu: uma amostra de livro que vira de página sozinha, com o nome da
// criança no texto. As ilustrações são os exemplos do próprio corujalulu.com.br.
const TROCA_MS = 5000;
const FLORESTA = {
  img: '/ofertas/livro-floresta.webp',
  texto: (n) => `No coração da floresta, os cogumelos acenderam um por um. “Eles estavam esperando por você, ${n}”, sussurrou a coruja.`,
};
const ESPACO = {
  img: '/ofertas/livro-espaco.webp',
  texto: (n) => `Três, dois, um... e a Terra ficou pequenininha lá embaixo. ${n} abriu os braços e deu bom-dia para as estrelas.`,
};
const VOO = {
  img: '/ofertas/livro-voo.webp',
  texto: (n) => `Naquela noite, o livro abriu as páginas como asas. ${n} segurou firme, e a aventura começou.`,
};

export default function OfertaLivro({ nome, menina, onFechar }) {
  const [pagina, setPagina] = useState(0);
  const paginas = menina ? [FLORESTA, VOO, ESPACO] : [ESPACO, VOO, FLORESTA];

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const t = setTimeout(() => setPagina((p) => (p + 1) % 3), TROCA_MS);
    return () => clearTimeout(t);
  }, [pagina]);

  return (
    <div style={{ background: '#FFF9EE', color: '#33254D' }}>
      <div style={{ position: 'relative', aspectRatio: '3 / 2', background: '#1D1440' }}>
        {paginas.map((p, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={p.img} src={p.img} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: i === pagina ? 1 : 0, transition: 'opacity .7s ease' }} />
        ))}
      </div>

      {/* Todas as páginas ocupam a mesma célula do grid: a caixa tem a altura do maior texto e não pula. */}
      <div style={{ display: 'grid', padding: '16px 24px 0' }}>
        {paginas.map((p, i) => (
          <p key={p.img} aria-hidden={i !== pagina} style={{ gridArea: '1 / 1', margin: 0, textWrap: 'balance', textAlign: 'center', fontFamily: 'var(--font-playfair), Georgia, serif', fontStyle: 'italic', fontSize: '16px', lineHeight: 1.5, color: '#4A3A66', opacity: i === pagina ? 1 : 0, transition: 'opacity .7s ease' }}>
            {p.texto(nome || 'pequeno herói')}
          </p>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        {paginas.map((p, i) => (
          <button key={p.img} type="button" onClick={() => setPagina(i)} aria-label={`Ver página ${i + 1}`} aria-current={i === pagina} style={{ width: '32px', height: '32px', display: 'grid', placeItems: 'center', border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}>
            <span style={{ width: i === pagina ? '18px' : '7px', height: '7px', borderRadius: '9px', background: i === pagina ? '#6B3FD4' : '#D5C8E8', transition: 'all .3s' }} />
          </button>
        ))}
      </div>

      <div style={{ padding: '8px 22px 18px', textAlign: 'center', borderTop: '1px solid #EFE3CD' }}>
        <h2 id="oferta-titulo" style={{ margin: '10px 0 6px', textWrap: 'balance', fontSize: '22px', lineHeight: 1.2, fontWeight: 800, color: '#33254D', fontFamily: 'var(--font-family-title)' }}>
          {nome ? `${nome} como personagem de um livro` : 'Sua criança como personagem de um livro'}
        </h2>
        <p style={{ margin: '0 0 14px', fontSize: '15px', lineHeight: 1.45, color: '#5D4F75' }}>
          A Coruja Lulu cria uma história ilustrada a partir da foto. Você vê a capa grátis antes de pagar.
        </p>
        <a href={LINK_CORUJA_LULU} target="_blank" rel="noopener" onClick={onFechar} style={{ display: 'block', textDecoration: 'none', fontWeight: 700, fontSize: '16px', padding: '14px', borderRadius: '14px', background: '#6B3FD4', color: '#fff' }}>
          Ver a capa do livro grátis
        </a>
        <button type="button" onClick={onFechar} style={{ width: '100%', minHeight: '42px', marginTop: '4px', border: 'none', background: 'transparent', color: '#6D6083', fontSize: '14px', fontFamily: 'inherit', cursor: 'pointer' }}>
          Agora não
        </button>
      </div>
    </div>
  );
}
