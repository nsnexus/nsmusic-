'use client';

import { giftTrackUrl } from '@/lib/giftShare';
import CartaPdfBotoes from '@/components/delivery/CartaPdfBotoes';
import { Suspense, useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { buildAudioProxySrc } from '@/lib/audioProxy';
import { Mail, Heart, Play, Pause } from 'lucide-react';
import CartaCartao from '@/components/CartaCartao';

// Página PÚBLICA da Carta Virtual (add-on, ver src/lib/pricing.js:carta_addon)
export function CartaView({ orderId: propOrderId }) {
  const searchParams = useSearchParams();
  const orderId = propOrderId || searchParams?.get('orderId') || searchParams?.get('id') || '';

  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [aberta, setAberta] = useState(false);
  const [tocando, setTocando] = useState(false);
  const audioRef = useRef(null);

  useEffect(() => {
    if (!orderId) {
      setErro('Link inválido.');
      setLoading(false);
      return;
    }
    let ativo = true;
    (async () => {
      try {
        let data = null;
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          if (json?.order) data = json.order;
        }

        if (!ativo) return;
        if (!data) {
          setErro('Carta não encontrada.');
        } else if (!data.hasCartaAccess && !data.cartaAddonPaid) {
          setErro('Esta carta ainda não foi liberada.');
        } else if (!data.cartaTexto) {
          setErro('Esta carta ainda está sendo escrita. Volte em instantes.');
        } else {
          setOrder(data);
        }
      } catch (e) {
        console.error('Erro ao carregar carta:', e);
        if (ativo) setErro('Não foi possível carregar agora.');
      } finally {
        if (ativo) setLoading(false);
      }
    })();
    return () => { ativo = false; };
  }, [orderId]);

  if (loading) {
    return <div style={estilos.centro}><p style={{ color: 'var(--text-secondary)' }}>Carregando...</p></div>;
  }

  if (erro || !order) {
    return (
      <div style={estilos.centro}>
        <div className="glass-card" style={{ padding: '28px', borderRadius: '16px', maxWidth: '420px', textAlign: 'center' }}>
          <p style={{ color: 'var(--text-secondary)', fontWeight: '600' }}>{erro || 'Carta não encontrada.'}</p>
        </div>
      </div>
    );
  }

  const honoree = order.honoreeName || '';
  const remetente = order.customerName || '';
  const texto = order.cartaTexto || '';

  // Faixa escolhida no editor (ver CartaAddonCard) — sem escolha salva, cai na faixa 0.
  const audioSrc = buildAudioProxySrc(order.cartaMusicaUrl || giftTrackUrl(order));

  // Um único toque abre o envelope E já dispara a música — navegador de celular exige gesto do
  // usuário pra tocar áudio, então isso é o mais perto de "abre e já toca sozinho" que dá pra
  // fazer sem o navegador bloquear (achado já documentado em /retrospectiva).
  const abrirCarta = () => {
    setAberta(true);
    const el = audioRef.current;
    if (el) {
      el.play().then(() => setTocando(true)).catch(() => setTocando(false));
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().then(() => setTocando(true)).catch(() => setTocando(false));
    } else {
      el.pause();
      setTocando(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(180deg, #fffdf7 0%, #fdf2f8 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
      {audioSrc && <audio ref={audioRef} src={audioSrc} loop onEnded={() => setTocando(false)} />}

      {!aberta ? (
        <button
          type="button"
          onClick={abrirCarta}
          style={{
            width: '100%',
            maxWidth: '360px',
            background: 'linear-gradient(160deg, #fdf2f8 0%, #fce7f3 100%)',
            border: '1.5px solid rgba(236, 72, 153, 0.35)',
            borderRadius: '20px',
            padding: '48px 24px',
            cursor: 'pointer',
            textAlign: 'center',
            boxShadow: '0 20px 50px rgba(157, 23, 77, 0.18)',
          }}
          aria-label="Abrir a carta"
        >
          <div style={{ display: "flex", justifyContent: "center", marginBottom: "4px" }}><Mail size={56} style={{ color: "#be185d" }} aria-hidden="true" /></div>
          <div
            style={{
              width: '46px',
              height: '46px',
              margin: '-23px auto 0',
              borderRadius: '50%',
              background: 'radial-gradient(circle at 35% 30%, #f472b6, #9d174d)',
              boxShadow: '0 3px 10px rgba(157, 23, 77, 0.5), inset 0 1px 2px rgba(255,255,255,0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              zIndex: 1,
            }}
            aria-hidden="true"
          >
            <Heart size={20} style={{ fill: "#ffffff", color: "#ffffff", filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.3))" }} aria-hidden="true" />
          </div>
          <div style={{ marginTop: '18px', fontFamily: "var(--font-family-gala, 'Cinzel', Georgia, serif)", fontSize: '1.2rem', color: '#9d174d', fontWeight: '700' }}>
            {remetente
              ? `Carta Especial de ${remetente}`
              : (honoree ? `Uma carta para ${honoree}` : 'Sua carta chegou')}
          </div>
          {honoree && (
            <div style={{ marginTop: '4px', fontSize: '0.9rem', color: '#db2777', fontWeight: '500' }}>
              para {honoree}
            </div>
          )}
          <div style={{ marginTop: '8px', fontSize: '0.85rem', color: '#be185d' }}>toque no lacre para abrir</div>
        </button>
      ) : (
        <div style={{ width: '100%', maxWidth: '480px' }}>
          <CartaCartao order={order} texto={texto} remetente={remetente} honoree={honoree} />

          {audioSrc && (
            <div style={{ textAlign: 'center', marginTop: '18px' }}>
              <button type="button" onClick={togglePlay} className="btn btn-secondary" style={{ padding: '12px 22px', minHeight: '44px', fontSize: '0.88rem', fontWeight: '600', cursor: 'pointer', borderRadius: '12px' }}>
                {tocando ? (<span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Pause size={15} aria-hidden="true" /><span>Pausar a música</span></span>) : (<span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Play size={15} aria-hidden="true" /><span>Tocar a música</span></span>)}
              </button>
            </div>
          )}

          <div style={{ marginTop: '18px' }}>
            <CartaPdfBotoes texto={texto} honoree={honoree} remetente={remetente} fotoUrl={order?.coverUrl || ''} url={typeof window !== 'undefined' ? window.location.href : ''} />
          </div>

          <p style={{ textAlign: 'center', marginTop: '24px', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            Feito com 💜 no <a href="/" style={{ color: '#9d174d', fontWeight: '600' }}>NS Music</a>
          </p>
        </div>
      )}
    </div>
  );
}

const estilos = {
  centro: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', background: 'linear-gradient(180deg, #fffdf7 0%, #fdf2f8 100%)' },
};

export default function CartaPage() {
  return (
    <Suspense fallback={<div style={estilos.centro}><p style={{ color: 'var(--text-secondary)' }}>Carregando...</p></div>}>
      <CartaView />
    </Suspense>
  );
}
