'use client';

import { useEffect, useRef, useState } from 'react';

// Faz o bloco "surgir" (sobe e aparece) quando entra na tela ao rolar. Sem IntersectionObserver
// (navegador antigo) ou com "reduzir movimento" ligado, já nasce visível — nunca esconde conteúdo.
export default function Reveal({ children, delay = 0, style, className = '', as: Tag = 'div' }) {
  const ref = useRef(null);
  const [visivel, setVisivel] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const reduzir = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduzir || typeof IntersectionObserver === 'undefined') {
      setVisivel(true);
      return undefined;
    }
    const obs = new IntersectionObserver((entradas) => {
      if (entradas.some((e) => e.isIntersecting)) {
        setVisivel(true);
        obs.disconnect();
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      className={`rt-reveal${visivel ? ' rt-in' : ''}${className ? ` ${className}` : ''}`}
      style={{ transitionDelay: visivel && delay ? `${delay}ms` : undefined, ...style }}
    >
      {children}
    </Tag>
  );
}
