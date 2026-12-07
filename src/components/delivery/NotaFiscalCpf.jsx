'use client';

import { useEffect, useState } from 'react';
import { copiarTexto } from '@/lib/copiarTexto';

// Nota fiscal do pedido pago: mostra a(s) nota(s) emitida(s) e, enquanto nenhuma saiu, deixa o
// cliente informar o CPF (opcional). Sem CPF a nota sai como "consumidor não identificado".
// Some por completo se a emissão automática estiver desligada (rota devolve ativo: false).
export default function NotaFiscalCpf({ orderId, customerName }) {
  const [estado, setEstado] = useState(null);
  const [cpf, setCpf] = useState('');
  const [nome, setNome] = useState(customerName || '');
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState(null);

  useEffect(() => {
    if (!orderId) return undefined;
    let ativo = true;
    fetch(`/api/nfse/tomador?orderId=${encodeURIComponent(orderId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (ativo) setEstado(d); })
      .catch(() => { if (ativo) setEstado(null); });
    return () => { ativo = false; };
  }, [orderId]);

  if (!estado?.ativo) return null;

  const formatarCpf = (v) => v.replace(/\D/g, '').slice(0, 11)
    .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');

  const salvar = async (e) => {
    e.preventDefault();
    setSalvando(true);
    setMensagem(null);
    try {
      const r = await fetch('/api/nfse/tomador', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, cpf, nome }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Não consegui salvar agora.');
      setEstado((s) => ({ ...s, cpf: d.cpf }));
      setMensagem({ tipo: 'ok', texto: 'CPF registrado. Ele vai aparecer na sua nota fiscal.' });
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: err.message });
    } finally {
      setSalvando(false);
    }
  };

  const notas = estado.notas || [];

  return (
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
                  setMensagem({ tipo: ok ? 'ok' : 'erro', texto: ok ? 'Chave copiada.' : 'Selecione a chave e copie manualmente.' });
                }}>Copiar</button>
              </div>
            </div>
          ))}
          <p className="nx-helper" style={{ marginTop: 10 }}>
            Para ver ou baixar a nota, cole a chave na{' '}
            <a href={estado.consultaPublica} target="_blank" rel="noopener noreferrer">consulta pública da NFS-e</a>.
          </p>
        </>
      ) : estado.cpf ? (
        <p style={{ margin: 0, fontSize: '0.9rem' }}>
          🧾 Sua nota fiscal vai sair no CPF <strong>{estado.cpf}</strong>. Ela aparece aqui quando for emitida.
        </p>
      ) : (
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: '0.92rem' }}>
            🧾 Precisa de nota fiscal no seu CPF? <span className="nx-helper">(opcional)</span>
          </summary>
          <form onSubmit={salvar} style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            <label className="nx-field">
              <span>CPF</span>
              <input inputMode="numeric" autoComplete="off" value={cpf} onChange={(e) => setCpf(formatarCpf(e.target.value))} placeholder="000.000.000-00" required />
            </label>
            <label className="nx-field">
              <span>Nome completo</span>
              <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={150} required />
            </label>
            <button type="submit" className="nx-button nx-primary" disabled={salvando}>
              {salvando ? 'Salvando…' : 'Usar este CPF na nota'}
            </button>
            <p className="nx-helper" style={{ margin: 0 }}>
              A nota é emitida cerca de {estado.esperaMinutos} min depois do pagamento. Sem CPF, ela sai normalmente, sem identificação.
            </p>
          </form>
        </details>
      )}
      {mensagem && (
        <p role="status" className={`nx-message ${mensagem.tipo === 'ok' ? 'nx-success' : 'nx-error'}`} style={{ marginTop: 10 }}>
          {mensagem.texto}
        </p>
      )}
    </section>
  );
}
