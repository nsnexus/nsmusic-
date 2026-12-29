'use client';

import { useEffect, useRef, useState } from 'react';
import { primeiroNomeCrianca } from '@/lib/ofertaLivroInfantil';
import { conviteDoPedido } from '@/lib/ofertaConvite';
import { escolherOferta } from '@/lib/ofertasEntrega';
import OfertaLivro from './OfertaLivro';
import OfertaConvite from './OfertaConvite';

// Pop-ups da Coruja Lulu (livro) e do NS Convites na entrega. Aparecem alguns segundos depois de a
// música ser liberada (para não atrapalhar o primeiro play/download), um por visita e uma vez por
// pedido neste aparelho. A regra de quem vê o quê está em src/lib/ofertasEntrega.js.
// Para conferir o visual num pedido pago: /entrega?orderId=...&oferta=livro (ou oferta=convite).
const ATRASO_MS = 7000;
const TIPOS = ['livro', 'convite'];
const chaveVisto = (tipo, id) => `nsmusic_oferta_${tipo}_${id}`;

function jaViu(tipo, id) {
  try { return Boolean(window.localStorage.getItem(chaveVisto(tipo, id))); } catch (e) { return false; }
}
function marcarVisto(tipo, id) {
  try { window.localStorage.setItem(chaveVisto(tipo, id), new Date().toISOString()); } catch (e) { /* storage bloqueado: só não lembra */ }
}

export default function OfertasEntrega({ order, orderId, pago }) {
  const [aberta, setAberta] = useState(null);
  const jaAbriuNestaVisita = useRef(false);
  const caixaRef = useRef(null);
  const id = order?.id || orderId || '';
  // Texto (e não o objeto `order`) nas dependências: a página recarrega o pedido de tempos em
  // tempos e um objeto novo reiniciaria o temporizador sem parar.
  const fila = [escolherOferta(order, { pago }), escolherOferta(order, { pago, vistos: ['livro'] }), escolherOferta(order, { pago, vistos: ['convite'] })]
    .filter((tipo, i, lista) => tipo && lista.indexOf(tipo) === i)
    .join(',');

  useEffect(() => {
    if (!id || !pago || jaAbriuNestaVisita.current) return undefined;
    const pedida = new URLSearchParams(window.location.search).get('oferta');
    const forcada = TIPOS.includes(pedida) ? pedida : null;
    const tipo = forcada || fila.split(',').find((t) => t && !jaViu(t, id));
    if (!tipo) return undefined;
    const t = setTimeout(() => {
      jaAbriuNestaVisita.current = true;
      if (!forcada) marcarVisto(tipo, id);
      setAberta(tipo);
    }, forcada ? 300 : ATRASO_MS);
    return () => clearTimeout(t);
  }, [id, pago, fila]);

  useEffect(() => {
    if (!aberta) return undefined;
    caixaRef.current?.focus();
    const aoTeclar = (e) => { if (e.key === 'Escape') setAberta(null); };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [aberta]);

  if (!aberta) return null;

  const fechar = () => setAberta(null);
  const menina = ['Filha', 'Neta', 'Sobrinha'].includes(order?.relationship || order?.recipientType);
  // `oferta=convite` num pedido sem festa: mostra o de aniversário, só para conferir o visual.
  const convite = conviteDoPedido(order) || conviteDoPedido({ ...order, occasion: 'Aniversário' });

  return (
    <div
      onClick={fechar}
      style={{
        position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(14, 8, 32, 0.74)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '14px',
        animation: 'ofertaFade .25s ease-out',
      }}
    >
      <style>{`
        @keyframes ofertaFade { from { opacity: 0 } to { opacity: 1 } }
        @keyframes ofertaSobe { from { transform: translateY(28px); opacity: 0 } to { transform: none; opacity: 1 } }
        @media (prefers-reduced-motion: reduce) { .oferta-caixa, .oferta-caixa * { animation: none !important; transition: none !important } }
      `}</style>
      <div
        ref={caixaRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="oferta-titulo"
        className="oferta-caixa"
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'relative', width: '100%', maxWidth: '390px', maxHeight: 'calc(100dvh - 28px)', overflowY: 'auto',
          borderRadius: '22px', boxShadow: '0 28px 70px rgba(0, 0, 0, 0.5)', outline: 'none',
          animation: 'ofertaSobe .35s ease-out', fontFamily: 'var(--font-family-body)',
        }}
      >
        <button
          type="button"
          onClick={fechar}
          aria-label="Fechar"
          style={{
            position: 'absolute', top: '10px', right: '10px', zIndex: 3, width: '40px', height: '40px', borderRadius: '50%',
            border: 'none', background: 'rgba(14, 8, 32, 0.6)', color: '#fff', fontSize: '17px', cursor: 'pointer',
          }}
        >
          ✕
        </button>
        {aberta === 'livro'
          ? <OfertaLivro nome={primeiroNomeCrianca(order)} menina={menina} onFechar={fechar} />
          : <OfertaConvite {...convite} onFechar={fechar} />}
      </div>
    </div>
  );
}
