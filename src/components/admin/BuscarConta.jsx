'use client';

import { useState } from 'react';
import { useBuscaContas } from '@/lib/useBuscaContas';

/** Busca a conta do cliente em todas as contas e vincula o pedido com um toque. */
export default function BuscarConta({ onVincular, ocupado }) {
  const [texto, setTexto] = useState('');
  const { contas, buscando, erro } = useBuscaContas(texto);
  const aviso = { margin: '10px 0 0', fontSize: '0.85rem', color: '#475569' };

  return (
    <div style={{ marginTop: '12px', padding: '12px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
      <label htmlFor="buscar-conta" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#0f172a', marginBottom: '8px' }}>
        E-mail, nome ou telefone da conta
      </label>
      <input
        id="buscar-conta" type="search" value={texto} onChange={(e) => setTexto(e.target.value)}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="cliente@gmail.com"
        style={{ width: '100%', boxSizing: 'border-box', padding: '11px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '16px' }}
      />
      {buscando && <p role="status" style={aviso}>Procurando em todas as contas…</p>}
      {erro && <p role="alert" style={{ ...aviso, color: '#b91c1c' }}>{erro}</p>}
      {contas?.length === 0 && <p role="status" style={aviso}>Nenhuma conta com “{texto.trim()}”. O cliente pode ter se cadastrado com outro e-mail.</p>}
      {contas?.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, maxHeight: '320px', overflowY: 'auto' }}>
          {contas.map((c) => (
            <li key={c.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderTop: '1px solid #e2e8f0' }}>
              <span style={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere', fontSize: '0.88rem', color: '#0f172a' }}>
                <strong>{c.email || 'Sem e-mail'}</strong>
                {(c.name || c.phone) && <span style={{ display: 'block', color: '#64748b', fontSize: '0.82rem' }}>{[c.name, c.phone].filter(Boolean).join(' · ')}</span>}
              </span>
              <button type="button" onClick={() => onVincular(c.id)} disabled={ocupado}
                style={{ padding: '10px 16px', borderRadius: '8px', border: 'none', background: '#1d4ed8', color: '#fff', fontWeight: 700, fontSize: '0.86rem', cursor: ocupado ? 'default' : 'pointer', opacity: ocupado ? 0.6 : 1 }}>
                {ocupado ? 'Vinculando…' : 'Vincular'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
