'use client';

import { useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Painel do pedido: trazer a música de outro pedido do mesmo cliente para este (ex.: pagou num pedido
// sem música e a música ficou em outro pedido, não pago). O outro pedido é arquivado.
// Ver api/admin/orders/puxar-musica e src/lib/puxarMusica.js.
export default function PuxarMusica({ orderId, onPuxada }) {
  const [origem, setOrigem] = useState('');
  const [substituir, setSubstituir] = useState(false);
  const [precisaSubstituir, setPrecisaSubstituir] = useState(false);
  const [estado, setEstado] = useState({ enviando: false, erro: '', ok: '' });

  const puxar = async () => {
    const ref = origem.trim();
    if (!ref) return;
    setEstado({ enviando: true, erro: '', ok: '' });
    try {
      const token = await getAdminAuthToken().catch(() => null);
      const res = await fetch('/api/admin/orders/puxar-musica', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ orderId, origem: ref, substituir }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json?.precisaSubstituir) setPrecisaSubstituir(true);
        throw new Error(json?.error || `Falha (HTTP ${res.status})`);
      }
      setEstado({ enviando: false, erro: '', ok: json.aviso || `Música do pedido ${json.origem} copiada para este. O outro pedido foi arquivado.` });
      setOrigem('');
      onPuxada?.();
    } catch (err) {
      setEstado({ enviando: false, erro: err?.message || 'Não consegui puxar a música.', ok: '' });
    }
  };

  return (
    <div style={{ marginTop: 18, padding: '14px', borderRadius: 10, border: '1px dashed #94a3b8', background: '#f8fafc' }}>
      <p style={{ margin: '0 0 4px', fontWeight: 800, color: '#0f172a', fontSize: '0.95rem' }}>🔀 Puxar música de outro pedido</p>
      <p style={{ margin: '0 0 10px', color: '#64748b', fontSize: '0.8rem', lineHeight: 1.4 }}>
        Para quando o cliente pagou neste pedido e a música ficou em outro (não pago). A música, a letra e o telefone (se faltar aqui) vêm para este pedido; o pagamento e o pacote deste ficam como estão. O outro pedido é arquivado.
      </p>
      <label htmlFor="puxar-musica-origem" style={{ display: 'block', fontSize: '0.8rem', color: '#334155', marginBottom: 6 }}>Número do outro pedido</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input
          id="puxar-musica-origem"
          value={origem}
          onChange={(e) => { setOrigem(e.target.value); setPrecisaSubstituir(false); }}
          placeholder="NS-XXXXXXXX-0000-2026"
          autoCapitalize="characters"
          style={{ flex: '1 1 220px', padding: '9px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.9rem' }}
        />
        <button
          type="button"
          onClick={puxar}
          disabled={estado.enviando || !origem.trim()}
          style={{ padding: '9px 14px', borderRadius: 8, border: 'none', background: '#4f46e5', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: estado.enviando || !origem.trim() ? 0.6 : 1 }}
        >
          {estado.enviando ? 'Copiando...' : 'Puxar música'}
        </button>
      </div>
      {precisaSubstituir && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, fontSize: '0.82rem', color: '#92400e' }}>
          <input type="checkbox" checked={substituir} onChange={(e) => setSubstituir(e.target.checked)} />
          Substituir a música que este pedido já tem
        </label>
      )}
      {estado.erro && <p role="alert" style={{ margin: '10px 0 0', color: '#b91c1c', fontSize: '0.82rem', fontWeight: 600 }}>{estado.erro}</p>}
      {estado.ok && <p role="status" style={{ margin: '10px 0 0', color: '#15803d', fontSize: '0.82rem', fontWeight: 600 }}>{estado.ok}</p>}
    </div>
  );
}
