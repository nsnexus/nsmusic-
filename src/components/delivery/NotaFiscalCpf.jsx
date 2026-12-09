'use client';

import { useCallback, useEffect, useState } from 'react';
import { copiarTexto } from '@/lib/copiarTexto';

// Nota fiscal do pedido pago.
//
// 1. Logo depois que a música é liberada, um pop-up pergunta "Quer CPF na nota fiscal?". O cliente
//    digita o CPF ou deixa em branco e aperta OK — qualquer resposta libera a emissão na hora (o
//    emissor da VPS pega no próximo ciclo). Quem não responde recebe a nota sem CPF depois do atraso.
// 2. Depois, o card mostra "emitindo…" e, quando a nota sai, o número e a chave de acesso.
//
// Some por completo quando o pedido não tem nota (emissão desligada ou venda anterior à ativação).

const ESPERA_POPUP_MS = 1500; // deixa o cliente ver a música liberada antes do pop-up
const CONSULTA_MS = 20000; // depois do OK, confere a cada 20 s se a nota saiu…
const MAX_CONSULTAS = 12; // …por até 4 minutos

const formatarCpf = (v) => v.replace(/\D/g, '').slice(0, 11)
  .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');

export default function NotaFiscalCpf({ orderId, customerName }) {
  const [estado, setEstado] = useState(null);
  const [popupAberto, setPopupAberto] = useState(false);
  const [cpf, setCpf] = useState('');
  const [nome, setNome] = useState(customerName || '');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [copiado, setCopiado] = useState('');
  const [acompanhando, setAcompanhando] = useState(false);

  const consultar = useCallback(async () => {
    const r = await fetch(`/api/nfse/tomador?orderId=${encodeURIComponent(orderId)}`, { cache: 'no-store' });
    return r.ok ? r.json() : null;
  }, [orderId]);

  useEffect(() => {
    if (!orderId) return undefined;
    let ativo = true;
    consultar().then((d) => { if (ativo) setEstado(d); }).catch(() => {});
    return () => { ativo = false; };
  }, [orderId, consultar]);

  // Abre o pop-up uma vez, se o cliente ainda não respondeu e nenhuma nota saiu.
  const precisaPerguntar = Boolean(estado?.ativo && !estado.respondido && !(estado.notas || []).length);
  useEffect(() => {
    if (!precisaPerguntar) return undefined;
    const t = setTimeout(() => setPopupAberto(true), ESPERA_POPUP_MS);
    return () => clearTimeout(t);
  }, [precisaPerguntar]);

  // Depois do OK, acompanha até a nota aparecer (com limite e cleanup).
  useEffect(() => {
    if (!acompanhando) return undefined;
    let vezes = 0;
    const t = setInterval(async () => {
      vezes += 1;
      try {
        const d = await consultar();
        if (d) setEstado(d);
        if (d?.notas?.length || vezes >= MAX_CONSULTAS) { clearInterval(t); setAcompanhando(false); }
      } catch {
        if (vezes >= MAX_CONSULTAS) { clearInterval(t); setAcompanhando(false); }
      }
    }, CONSULTA_MS);
    return () => clearInterval(t);
  }, [acompanhando, consultar]);

  if (!estado?.ativo) return null;

  const confirmar = async (e) => {
    e.preventDefault();
    setSalvando(true);
    setErro('');
    try {
      const r = await fetch('/api/nfse/tomador', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, cpf, nome }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 409) {
        // A nota já saiu (ou o pedido não tem nota): não há o que perguntar, só fechar e atualizar.
        setPopupAberto(false);
        const atual = await consultar().catch(() => null);
        if (atual) setEstado(atual);
        return;
      }
      if (!r.ok) throw new Error(d.error || 'Não consegui registrar agora. Tente de novo.');
      setEstado((s) => ({ ...s, respondido: true, cpf: d.cpf || '' }));
      setPopupAberto(false);
      setAcompanhando(true);
    } catch (err) {
      setErro(err.message);
    } finally {
      setSalvando(false);
    }
  };

  const notas = estado.notas || [];
  const temCpf = cpf.replace(/\D/g, '').length > 0;

  return (
    <>
      {(notas.length > 0 || estado.respondido) && (
        <section className="nx-card" aria-label="Nota fiscal" style={{ marginTop: 18, padding: '16px 18px' }}>
          {notas.length > 0 ? (
            <>
              <strong style={{ display: 'block', fontSize: '0.95rem' }}>🧾 Nota fiscal emitida</strong>
              {notas.map((n) => (
                <div key={n.chave} style={{ marginTop: 10 }}>
                  <span className="nx-helper">Nº {n.numero || '—'} · chave de acesso:</span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
                    <code style={{ fontSize: '0.72rem', wordBreak: 'break-all', flex: '1 1 220px' }}>{n.chave}</code>
                    <button type="button" className="nx-text-button" onClick={async () => {
                      const ok = await copiarTexto(n.chave).catch(() => false);
                      setCopiado(ok ? 'Chave copiada.' : 'Selecione a chave e copie manualmente.');
                    }}>Copiar</button>
                  </div>
                </div>
              ))}
              <p className="nx-helper" style={{ marginTop: 10 }}>
                Para ver ou baixar a nota, cole a chave na{' '}
                <a href={estado.consultaPublica} target="_blank" rel="noopener noreferrer">consulta pública da NFS-e</a>.
              </p>
              {copiado && <p role="status" className="nx-helper">{copiado}</p>}
            </>
          ) : (
            <p style={{ margin: 0, fontSize: '0.9rem' }}>
              🧾 Sua nota fiscal está sendo emitida{estado.cpf ? <> no CPF <strong>{estado.cpf}</strong></> : ' (sem CPF)'}. Ela aparece aqui em instantes.
            </p>
          )}
        </section>
      )}

      {popupAberto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="nf-popup-titulo"
          style={{
            position: 'fixed', inset: 0, zIndex: 9500, display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
            padding: 16, background: 'rgba(20, 12, 28, 0.55)',
          }}
        >
          <form
            onSubmit={confirmar}
            className="nx-card"
            style={{ width: '100%', maxWidth: 420, padding: '22px 20px 20px', marginBottom: 'max(8px, env(safe-area-inset-bottom))', boxShadow: '0 20px 60px rgba(0,0,0,0.35)' }}
          >
            <p style={{ margin: 0, fontSize: '0.8rem', fontWeight: 700, color: '#15803d' }}>✅ Pagamento confirmado · música liberada</p>
            <h2 id="nf-popup-titulo" style={{ margin: '8px 0 4px', fontSize: '1.15rem' }}>🧾 Quer CPF na nota fiscal?</h2>
            <p className="nx-helper" style={{ margin: '0 0 14px' }}>
              É opcional. Se não precisar, deixe em branco e toque em OK.
            </p>
            <label className="nx-field">
              <span>CPF (opcional)</span>
              <input
                inputMode="numeric"
                autoComplete="off"
                value={cpf}
                onChange={(e) => setCpf(formatarCpf(e.target.value))}
                placeholder="000.000.000-00"
              />
            </label>
            {temCpf && (
              <label className="nx-field" style={{ marginTop: 10 }}>
                <span>Nome completo</span>
                <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={150} required />
              </label>
            )}
            {erro && <p role="alert" className="nx-message nx-error" style={{ marginTop: 10 }}>{erro}</p>}
            <button type="submit" className="nx-button nx-primary" disabled={salvando} style={{ width: '100%', marginTop: 14 }}>
              {salvando ? 'Registrando…' : 'OK'}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
