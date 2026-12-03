'use client';

import { useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// "Testar Efí": cria uma cobrança de teste e mostra em que etapa a Efí recusou e por quê
// (rota /api/admin/efi-teste). Serve para descobrir na hora por que o Pix parou de gerar.
export default function TesteEfi() {
  const [estado, setEstado] = useState('parado'); // parado | testando | pronto
  const [resultado, setResultado] = useState(null);
  const [erro, setErro] = useState('');

  const testar = async () => {
    setEstado('testando');
    setErro('');
    setResultado(null);
    try {
      const token = await getAdminAuthToken();
      const res = await fetch('/api/admin/efi-teste', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) throw new Error(json?.error || `Falha no teste (HTTP ${res.status})`);
      setResultado(json);
    } catch (err) {
      setErro(err.message);
    } finally {
      setEstado('pronto');
    }
  };

  return (
    <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 14, padding: 16, marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong style={{ fontSize: '1rem' }}>Pix da Efí</strong>
          <div style={{ fontSize: '0.82rem', color: '#6b7280' }}>Testa se o Pix está gerando e mostra o motivo quando não está.</div>
        </div>
        <button type="button" onClick={testar} disabled={estado === 'testando'}
          style={{ padding: '10px 16px', borderRadius: 10, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: estado === 'testando' ? 0.6 : 1 }}>
          {estado === 'testando' ? 'Testando…' : 'Testar Efí'}
        </button>
      </div>
      {erro && <p role="alert" style={{ color: '#b91c1c', margin: '12px 0 0' }}>{erro}</p>}
      {resultado && (
        <div style={{ marginTop: 12, fontSize: '0.88rem' }}>
          <p style={{ margin: '0 0 8px', fontWeight: 800, color: resultado.ok ? '#15803d' : '#b91c1c' }}>
            {resultado.ok ? '✅ Pix da Efí gerando normalmente.' : '❌ A Efí recusou.'}
          </p>
          <p style={{ margin: '0 0 8px', color: '#6b7280' }}>Ambiente: {resultado.ambiente} · chave {resultado.chave}</p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {resultado.etapas.map((e) => (
              <li key={e.etapa} style={{ marginBottom: 4 }}>
                {e.ok ? '✅' : '❌'} {e.etapa} ({(e.ms / 1000).toFixed(1)} s)
                {!e.ok && <> — {e.http ? `HTTP ${e.http} · ` : ''}{e.motivo}</>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
