'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Search, X, Download, RefreshCw } from 'lucide-react';
import { getAdminAuthToken } from '@/lib/authClient';
import CartaoPedido from '@/components/atendimento/CartaoPedido';
import PedidosDoNumero from '@/components/atendimento/PedidosDoNumero';

// App de atendimento (instalável no celular): achar o pedido do cliente e mandar as músicas rápido.
// Só consulta o banco quando o usuário preenche a busca e clica em "Buscar" (ou aperta Enter).

const fundo = '#0b1120';
const texto = '#f1f5f9';
const fraco = '#94a3b8';

export default function AtendimentoPage() {
  const [termo, setTermo] = useState('');
  const [termoBuscado, setTermoBuscado] = useState('');
  const [buscou, setBuscou] = useState(false);
  const [resultados, setResultados] = useState([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [curto, setCurto] = useState(false);
  const [pix, setPix] = useState(null);
  const [aviso2, setAviso2] = useState('');
  const [doMesmoNumero, setDoMesmoNumero] = useState(null);
  const [semLogin, setSemLogin] = useState(false);
  const [aberto, setAberto] = useState('');
  const [tocando, setTocando] = useState('');
  const [aviso, setAviso] = useState('');
  const [instalar, setInstalar] = useState(null);
  const audioRef = useRef(null);
  const buscaRef = useRef(null);
  const avisoTimer = useRef(null);
  const controleRef = useRef(null);

  const avisar = useCallback((msg) => {
    setAviso(msg);
    clearTimeout(avisoTimer.current);
    avisoTimer.current = setTimeout(() => setAviso(''), 3500);
  }, []);

  useEffect(() => () => {
    clearTimeout(avisoTimer.current);
    controleRef.current?.abort();
  }, []);

  const chamarApi = useCallback(async (url, init = {}) => {
    const token = await getAdminAuthToken();
    if (!token) { setSemLogin(true); return null; }
    const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
    if (res.status === 401 || res.status === 403) { setSemLogin(true); return null; }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `Falha na comunicação (erro ${res.status}).`);
    return json;
  }, []);

  const limparBusca = useCallback(() => {
    controleRef.current?.abort();
    setTermo('');
    setTermoBuscado('');
    setBuscou(false);
    setResultados([]);
    setErro('');
    setCurto(false);
    setPix(null);
    setAviso2('');
    setDoMesmoNumero(null);
    setAberto('');
    setCarregando(false);
    buscaRef.current?.focus();
  }, []);

  const executarBusca = useCallback(async (textoParaBuscar) => {
    const q = String(textoParaBuscar ?? termo).trim();
    if (!q) {
      avisar('Digite ou cole o pedido, telefone, nome ou ID do Pix.');
      buscaRef.current?.focus();
      return;
    }
    controleRef.current?.abort();
    const controle = new AbortController();
    controleRef.current = controle;

    setTermoBuscado(q);
    setBuscou(true);
    setCarregando(true);
    setErro('');
    try {
      const url = `/api/admin/atendimento/buscar?q=${encodeURIComponent(q)}`;
      let json;
      try {
        json = await chamarApi(url, { signal: controle.signal });
      } catch (primeiro) {
        if (primeiro?.name === 'AbortError') throw primeiro;
        json = await chamarApi(url, { signal: controle.signal }); // banco lento: uma segunda tentativa
      }
      if (!json || controle.signal.aborted) return;
      setResultados(json.resultados || []);
      setCurto(json.tipo === 'curto');
      setPix(json.pix || null);
      setAviso2(json.aviso || '');
      setDoMesmoNumero(json.doMesmoNumero || null);
      const lista = json.resultados || [];
      setAberto((atual) => (lista.length === 1 ? lista[0].id : lista.some((p) => p.id === atual) ? atual : ''));
    } catch (err) {
      if (err?.name !== 'AbortError') setErro(err.message || 'A busca falhou.');
    } finally {
      if (!controle.signal.aborted) setCarregando(false);
    }
  }, [termo, chamarApi, avisar]);

  // "Instalar app" do Android + service worker (exigido para a instalação).
  useEffect(() => {
    const aoOferecer = (e) => { e.preventDefault(); setInstalar(e); };
    window.addEventListener('beforeinstallprompt', aoOferecer);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/atendimento-sw.js', { scope: '/admin/atendimento' }).catch((err) => console.warn('[atendimento] SW não registrado:', err?.name));
    }
    return () => window.removeEventListener('beforeinstallprompt', aoOferecer);
  }, []);

  const tocar = useCallback((chave, src) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (tocando === chave) { audio.pause(); setTocando(''); return; }
    audio.src = src;
    audio.play().then(() => setTocando(chave)).catch(() => { setTocando(''); avisar('Não consegui tocar esta faixa.'); });
  }, [tocando, avisar]);

  if (semLogin) {
    return (
      <main style={{ minHeight: '100vh', background: fundo, color: texto, display: 'grid', placeItems: 'center', padding: '24px', textAlign: 'center' }}>
        <div>
          <h1 style={{ fontSize: '1.3rem', margin: '0 0 8px', color: texto }}>Entre como admin</h1>
          <p style={{ color: fraco, margin: '0 0 18px' }}>Faça login uma vez; depois o app abre direto.</p>
          <a href="/admin/login?next=/admin/atendimento" style={{ display: 'inline-block', padding: '14px 22px', borderRadius: '12px', background: '#22c55e', color: '#04130a', fontWeight: 800, textDecoration: 'none' }}>Entrar</a>
        </div>
      </main>
    );
  }

  return (
    <main style={{ minHeight: '100vh', background: fundo, color: texto, paddingBottom: '90px', fontFamily: 'var(--font-family-body)' }}>
      <audio ref={audioRef} onEnded={() => setTocando('')} preload="none" />
      <header style={{ position: 'sticky', top: 0, zIndex: 5, background: fundo, padding: 'calc(env(safe-area-inset-top) + 12px) 14px 12px', borderBottom: '1px solid #1e2a47' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
          <h1 style={{ fontSize: '1.15rem', fontWeight: 900, margin: 0, color: texto }}>Atendimento</h1>
          <div style={{ display: 'flex', gap: '8px' }}>
            {instalar && (
              <button type="button" onClick={async () => { instalar.prompt(); await instalar.userChoice.catch(() => null); setInstalar(null); }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 12px', borderRadius: '10px', border: 'none', background: '#22c55e', color: '#04130a', fontWeight: 800 }}>
                <Download size={16} /> Instalar app
              </button>
            )}
            <button type="button" aria-label="Atualizar" disabled={!termoBuscado || carregando} onClick={() => executarBusca(termoBuscado)}
              style={{ display: 'inline-flex', alignItems: 'center', padding: '8px', borderRadius: '10px', border: '1px solid #1e2a47', background: 'transparent', color: termoBuscado ? texto : fraco, opacity: (!termoBuscado || carregando) ? 0.5 : 1 }}>
              <RefreshCw size={18} />
            </button>
          </div>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); executarBusca(termo); }} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <label htmlFor="busca-atendimento" style={{ position: 'absolute', left: '-9999px' }}>Buscar pedido</label>
          <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
            <Search size={18} color={fraco} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            <input id="busca-atendimento" ref={buscaRef} type="search" enterKeyHint="search" autoComplete="off" autoFocus
              value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Pedido, telefone, nome ou ID do Pix"
              style={{ width: '100%', boxSizing: 'border-box', height: '50px', padding: '0 40px 0 42px', borderRadius: '14px', border: '1px solid #334155', background: '#111c33', color: texto, fontSize: '16px', outline: 'none' }} />
            {termo && (
              <button type="button" aria-label="Limpar busca" onClick={limparBusca}
                style={{ position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)', padding: '8px', border: 'none', background: 'transparent', color: fraco, cursor: 'pointer' }}>
                <X size={18} />
              </button>
            )}
          </div>
          <button type="submit" disabled={carregando}
            style={{ height: '50px', padding: '0 18px', borderRadius: '14px', border: 'none', background: '#22c55e', color: '#04130a', fontWeight: 800, fontSize: '0.95rem', cursor: 'pointer', flexShrink: 0, opacity: carregando ? 0.7 : 1 }}>
            {carregando ? 'Buscando…' : 'Buscar'}
          </button>
        </form>
      </header>

      <section style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {buscou && (
          <div style={{ fontSize: '0.78rem', color: fraco, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            {carregando ? 'Buscando…' : `${resultados.length} resultado(s)`}
          </div>
        )}
        {!buscou && !carregando && (
          <p style={{ color: fraco, textAlign: 'center', padding: '44px 16px', margin: 0, lineHeight: 1.5 }}>
            Digite ou cole o número do pedido, telefone, nome ou ID do Pix e toque em <strong style={{ color: texto }}>Buscar</strong>.
          </p>
        )}
        {erro && (
          <div role="alert" style={{ padding: '12px', borderRadius: '12px', background: '#3f1d1d', color: '#fecaca', fontSize: '0.9rem' }}>
            {erro} <button type="button" onClick={() => executarBusca(termoBuscado || termo)} style={{ marginLeft: '6px', background: 'transparent', border: 'none', color: '#fff', fontWeight: 800, textDecoration: 'underline' }}>Tentar de novo</button>
          </div>
        )}
        {!carregando && pix && (
          <div style={{ padding: '12px', borderRadius: '12px', background: '#0f2a1d', border: '1px solid #166534', color: '#bbf7d0', fontSize: '0.88rem', lineHeight: 1.5 }}>
            <strong>Pix encontrado na Efí</strong><br />
            {`R$ ${Number(pix.valor || 0).toFixed(2).replace('.', ',')}`} · {pix.horario ? new Date(pix.horario).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : ''}
            {pix.pagadorNome ? <><br />Pagador: {pix.pagadorNome}</> : null}
            {pix.devolvido > 0 ? <><br /><span style={{ color: '#fca5a5' }}>Já devolvido: R$ {pix.devolvido.toFixed(2).replace('.', ',')}</span></> : null}
          </div>
        )}
        {!carregando && aviso2 && (
          <div role="status" style={{ padding: '12px', borderRadius: '12px', background: '#3b2f0b', color: '#fde68a', fontSize: '0.88rem' }}>{aviso2}</div>
        )}
        {buscou && !carregando && !erro && !aviso2 && resultados.length === 0 && (
          <p style={{ color: fraco, textAlign: 'center', padding: '30px 0' }}>
            {curto ? 'Digite pelo menos 2 letras ou 4 números.' : 'Nenhum pedido encontrado.'}
          </p>
        )}
        {buscou && !carregando && termoBuscado && (
          <PedidosDoNumero resumo={doMesmoNumero} onBuscar={(numero) => { setTermo(numero); executarBusca(numero); }} />
        )}
        {resultados.map((p) => (
          <CartaoPedido key={p.id} pedido={p} aberto={aberto === p.id} onAbrir={() => setAberto(aberto === p.id ? '' : p.id)}
            tocando={tocando} onTocar={tocar} avisar={avisar} chamarApi={chamarApi} />
        ))}
      </section>

      {aviso && (
        <div role="status" style={{ position: 'fixed', left: '14px', right: '14px', bottom: 'calc(env(safe-area-inset-bottom) + 16px)', padding: '14px 16px', borderRadius: '14px', background: '#f1f5f9', color: '#0f172a', fontWeight: 700, boxShadow: '0 10px 30px rgba(0,0,0,.4)', zIndex: 10 }}>
          {aviso}
        </div>
      )}
    </main>
  );
}
