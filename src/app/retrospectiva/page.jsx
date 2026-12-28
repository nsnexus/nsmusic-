'use client';

import { giftTrackUrl } from '@/lib/giftShare';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { buildAudioProxySrc } from '@/lib/audioProxy';
import { ordenarMomentos } from '@/lib/retrospectivaTempo';
import MedidorAmor from '@/components/MedidorAmor';
import ReelsViewer from '@/components/ReelsViewer';
import AberturaSurpresa from '@/components/retrospectiva/AberturaSurpresa';
import ContadorJuntos from '@/components/retrospectiva/ContadorJuntos';
import LinhaDoTempo from '@/components/retrospectiva/LinhaDoTempo';
import AlbumFotos from '@/components/retrospectiva/AlbumFotos';
import MedidorChamada from '@/components/retrospectiva/MedidorChamada';
import QuizLembrancas from '@/components/retrospectiva/QuizLembrancas';
import PlayerFlutuante from '@/components/retrospectiva/PlayerFlutuante';
import Reveal from '@/components/retrospectiva/Reveal';

// Página PÚBLICA da Retrospectiva (add-on, ver src/lib/pricing.js:retrospectiva_addon) — é o link
// que o cliente manda pra família. Diferente do Vídeo Homenagem, aqui nada é renderizado: abre na
// hora, toca a música de fundo e funciona em qualquer celular.
//
// Redesenho 07/12/2026 ("deixe mais bonita, faça algo que encante"): uma identidade só — noite
// estrelada com dourado e rosa — no lugar de cinco fundos diferentes; tela de abertura "toque para
// abrir" (o toque libera o áudio no celular); player fixo; linha do tempo em uma coluna; final com a
// assinatura de quem preparou. Estilos em globals.css, prefixo `.rt-`.
//
// Sem segmento dinâmico ([id]) — usa `?orderId=` em query string, então não precisa de
// `export const runtime = 'edge'` (ver .claude/rules/frontend.md). /r/[id] reaproveita RetrospectivaView.
//
// SEGURANÇA: só exibe quando o add-on está pago (hasRetrospectivaAccess). O conteúdo é público por
// natureza (é pra ser compartilhado), mas nunca expõe dado de pagamento nem contato do cliente.

function Centro({ children }) {
  return (
    <div className="rt-pagina" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
      <div className="rt-ceu" aria-hidden="true" />
      <div style={{ position: 'relative', textAlign: 'center' }}>{children}</div>
    </div>
  );
}

export function RetrospectivaView({ orderId: propOrderId }) {
  const searchParams = useSearchParams();
  const orderId = propOrderId || searchParams?.get('orderId') || searchParams?.get('id') || '';

  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [abertura, setAbertura] = useState(true);
  const [tocando, setTocando] = useState(false);
  const [medidorAberto, setMedidorAberto] = useState(false);
  const [reelsIndex, setReelsIndex] = useState(null);
  const audioRef = useRef(null);

  useEffect(() => {
    if (!orderId) {
      setErro('Link inválido.');
      setLoading(false);
      return undefined;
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
          setErro('Retrospectiva não encontrada.');
        } else if (!data.hasRetrospectivaAccess && !data.retrospectivaAddonPaid) {
          setErro('Esta retrospectiva ainda não foi liberada.');
        } else {
          setOrder(data);
        }
      } catch (e) {
        console.error('Erro ao carregar retrospectiva:', e?.message);
        if (ativo) setErro('Não foi possível carregar agora.');
      } finally {
        if (ativo) setLoading(false);
      }
    })();
    return () => { ativo = false; };
  }, [orderId]);

  const tocar = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    el.play().then(() => setTocando(true)).catch(() => setTocando(false));
  }, []);

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) tocar();
    else { el.pause(); setTocando(false); }
  }, [tocar]);

  const abrirPresente = useCallback(() => {
    window.scrollTo(0, 0);
    tocar();
  }, [tocar]);

  const fecharAbertura = useCallback(() => setAbertura(false), []);

  if (loading) {
    return (
      <Centro>
        <span className="rt-carregando" aria-hidden="true">♥</span>
        <p style={{ color: 'rgba(255,255,255,0.7)', marginTop: '14px' }}>Preparando a surpresa…</p>
      </Centro>
    );
  }

  if (erro || !order) {
    return (
      <Centro>
        <div className="rt-vidro" style={{ padding: '28px', maxWidth: '420px' }}>
          <p style={{ color: '#fff', fontWeight: 600, margin: 0 }}>{erro || 'Retrospectiva não encontrada.'}</p>
        </div>
      </Centro>
    );
  }

  const retro = order.retrospectiva || {};
  const honoree = String(order.honoreeName || '').trim();
  const customer = String(order.customerName || '').trim().split(/\s+/)[0] || '';
  const titulo = retro.titulo || (honoree ? `Nossa história com ${honoree}` : 'Nossa história');
  // Fotos do Vídeo Homenagem (quem comprou) + fotos enviadas na própria retrospectiva.
  const fotosDoVideo = Array.isArray(order.slideshowImages) ? order.slideshowImages : [];
  const fotosProprias = Array.isArray(retro.fotos) ? retro.fotos : [];
  const fotos = [...new Set([...fotosDoVideo, ...fotosProprias].filter(Boolean))];
  const momentos = ordenarMomentos(retro.momentos);
  const audioSrc = buildAudioProxySrc(giftTrackUrl(order));
  const capa = order.coverUrl || fotos[0] || '';

  return (
    <div className="rt-pagina">
      <div className="rt-ceu" aria-hidden="true" />
      <div className="rt-coracoes" aria-hidden="true">
        {Array.from({ length: 9 }).map((_, i) => <span key={i}>♥</span>)}
      </div>

      {audioSrc && <audio ref={audioRef} src={audioSrc} loop preload="auto" onPause={() => setTocando(false)} onPlay={() => setTocando(true)} />}

      {abertura && (
        <AberturaSurpresa
          honoree={honoree}
          customer={customer}
          coverUrl={capa}
          onAbrir={abrirPresente}
          onFechar={fecharAbertura}
        />
      )}

      {/* Capa — vídeo em loop (public/hero/retrospectiva.mp4, enviado pelo dono em 04/09/2026).
          `muted` + `playsInline` são obrigatórios para o autoplay no celular. O véu termina na cor
          da página, para a capa não acabar numa linha reta. */}
      <header className="rt-capa">
        <video src="/hero/retrospectiva.mp4" autoPlay muted loop playsInline aria-hidden="true" className="rt-capa-video" />
        <div className="rt-capa-veu" aria-hidden="true" />

        <div className={`rt-capa-conteudo${abertura ? '' : ' rt-capa-in'}`}>
          {capa && (
            <div className="rt-capa-foto">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={capa} alt={honoree ? `Foto de ${honoree}` : 'Foto da homenagem'} />
            </div>
          )}
          <h1 className="rt-capa-titulo">{titulo}</h1>
          <div className="rt-divisor" aria-hidden="true"><span /><b>♥</b><span /></div>
          {customer && honoree ? (
            <p className="rt-capa-dedicatoria">de {customer}, para {honoree}</p>
          ) : (
            <p className="rt-capa-sub">Cada detalhe, cada momento, cada lembrança.</p>
          )}

          {retro.dataInicio && (
            <div style={{ marginTop: '30px' }}>
              <ContadorJuntos dataInicio={retro.dataInicio} label={retro.contadorLabel} />
            </div>
          )}

          <a href="#rt-historia" className="rt-rolar">
            <span>role para reviver</span>
            <span className="rt-rolar-seta" aria-hidden="true">⌄</span>
          </a>
        </div>
      </header>

      <main id="rt-historia" style={{ position: 'relative', zIndex: 1 }}>
        <LinhaDoTempo momentos={momentos} />
        <AlbumFotos fotos={fotos} onAbrirReels={setReelsIndex} />
        <MedidorChamada onAbrir={() => setMedidorAberto(true)} />
        <QuizLembrancas quiz={retro.quiz} />

        {/* Final — a assinatura de quem preparou fecha a história. Frase neutra de propósito: serve
            para casal, mãe, avó e também para homenagem a quem já partiu. */}
        <section className="rt-secao rt-final">
          <Reveal>
            <span className="rt-final-coracao" aria-hidden="true">♥</span>
            <p className="rt-final-frase">
              Cada momento dessa história mora para sempre no coração.
            </p>
            {customer && (
              <p className="rt-final-assinatura">
                <span>com todo amor,</span>
                {customer}
              </p>
            )}
            {audioSrc && (
              <button type="button" className="rt-botao rt-botao-rosa" onClick={togglePlay} style={{ marginTop: '26px' }}>
                {tocando ? '❚❚ Pausar nossa música' : '▶ Ouvir nossa música de novo'}
              </button>
            )}
          </Reveal>
        </section>
      </main>

      <footer className="rt-rodape">
        <p>Quer emocionar alguém também?</p>
        <a href="/">Crie uma música personalizada no <strong>NS Music</strong> →</a>
      </footer>

      {audioSrc && (
        <PlayerFlutuante
          tocando={tocando}
          onToggle={togglePlay}
          visivel={!abertura && !medidorAberto && reelsIndex === null}
        />
      )}

      {medidorAberto && (
        <MedidorAmor honoreeName={honoree} customerName={order.customerName} onClose={() => setMedidorAberto(false)} />
      )}

      {reelsIndex !== null && (
        <ReelsViewer
          fotos={fotos}
          indiceInicial={reelsIndex}
          onClose={() => setReelsIndex(null)}
          titulo={honoree ? `Nossas fotos com ${honoree}` : 'Nossas fotos'}
        />
      )}
    </div>
  );
}

export default function RetrospectivaPage() {
  return (
    <Suspense
      fallback={(
        <Centro>
          <span className="rt-carregando" aria-hidden="true">♥</span>
        </Centro>
      )}
    >
      <RetrospectivaView />
    </Suspense>
  );
}
