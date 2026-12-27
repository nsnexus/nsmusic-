'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Painel: gera de novo os pedidos que falharam nas últimas 24 h (queda da Kie, crédito zerado). Um
// toque vai até o fim, de lote em lote, com a tela aberta. Ver api/admin/regerar-falhas.
const CREDITOS_POR_MUSICA = 12;

export default function RegerarFalhas() {
  const [total, setTotal] = useState(null);
  const [previas, setPrevias] = useState(0);
  const [rodando, setRodando] = useState('');
  const [msg, setMsg] = useState('');
  const [erro, setErro] = useState('');
  const parar = useRef(false);

  const chamar = useCallback(async (method, dados) => {
    const token = await getAdminAuthToken().catch(() => null);
    const res = await fetch('/api/admin/regerar-falhas', {
      method,
      headers: { ...(dados ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(dados ? { body: JSON.stringify(dados) } : {}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `Falha (HTTP ${res.status})`);
    return json;
  }, []);

  const contar = useCallback(async () => {
    try {
      const r = await chamar('GET');
      setTotal(r.total);
      setPrevias(r.previas || 0);
    } catch { setTotal(null); }
  }, [chamar]);

  useEffect(() => {
    contar();
    return () => { parar.current = true; };
  }, [contar]);

  const gerarTudo = async (grupo) => {
    const n = grupo === 'previas' ? previas : total;
    const aviso = grupo === 'previas'
      ? `Gerar ${n} prévias de quem ainda não pagou?\n\nGasta uns ${(n * CREDITOS_POR_MUSICA).toLocaleString('pt-BR')} créditos da Kie, e cada cliente recebe o aviso de música pronta no WhatsApp na hora.`
      : `Gerar de novo os ${n} pedidos pagos?\n\nGasta uns ${(n * CREDITOS_POR_MUSICA).toLocaleString('pt-BR')} créditos da Kie.`;
    if (!window.confirm(aviso)) return;
    parar.current = false;
    setRodando(grupo);
    setErro('');
    setMsg('Começando… deixe esta tela aberta.');
    const inicio = new Date().toISOString();
    let feitos = 0;
    let falhas = 0;
    try {
      while (!parar.current) {
        // eslint-disable-next-line no-await-in-loop
        const r = await chamar('POST', { grupo, inicio });
        feitos += r.iniciados;
        falhas += r.falharam;
        const resumo = `${feitos} gerando${falhas ? ` · ${falhas} falharam` : ''}`;
        if (!r.iniciados && r.falharam) {
          setErro('Parei: um lote inteiro falhou. Confira o saldo da Kie e toque de novo.');
          setMsg(`${resumo} · faltam ${r.restantes}.`);
          break;
        }
        if (!r.restantes) { setMsg(`✅ Terminou: ${resumo}.`); break; }
        setMsg(`${resumo} · faltam ${r.restantes}. Deixe esta tela aberta.`);
      }
      if (parar.current) setMsg(`Parado: ${feitos} gerando.`);
    } catch (err) {
      setErro(`${err?.message || 'Não consegui gerar.'} Toque de novo para continuar de onde parou.`);
      setMsg(feitos ? `${feitos} gerando.` : '');
    } finally {
      setRodando('');
      contar();
    }
  };

  if (!total && !previas && !msg && !erro) return null;

  const botao = (grupo, texto, cor, n) => (
    <button
      type="button"
      onClick={() => gerarTudo(grupo)}
      disabled={Boolean(rodando) || !n}
      style={{ padding: '11px 14px', borderRadius: 8, border: 'none', fontWeight: 800, background: rodando || !n ? '#cbd5e1' : cor, color: '#fff', cursor: rodando || !n ? 'not-allowed' : 'pointer' }}
    >
      {rodando === grupo ? 'Gerando…' : texto}
    </button>
  );

  return (
    <div style={{ margin: '0 0 16px', padding: '12px 14px', borderRadius: 10, border: '1px solid #fca5a5', background: '#fef2f2', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
      <span style={{ fontSize: '0.88rem', color: '#7f1d1d' }}>
        Falharam na geração nas últimas 24 h: <strong>{total ?? '…'} pago(s)</strong> e <strong>{previas} cliente(s) sem prévia</strong>.
        {msg && <span role="status" style={{ display: 'block', marginTop: 4, color: '#14532d', fontWeight: 700 }}>{msg}</span>}
        {erro && <span role="alert" style={{ display: 'block', marginTop: 4, color: '#b91c1c' }}>❌ {erro}</span>}
      </span>
      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {botao('pagos', '🔁 Gerar todos os pagos', '#dc2626', total)}
        {botao('previas', '🎧 Gerar prévias (não pagos)', '#7c3aed', previas)}
        {rodando && (
          <button type="button" onClick={() => { parar.current = true; }} style={{ padding: '11px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700, cursor: 'pointer' }}>Parar</button>
        )}
      </span>
    </div>
  );
}
