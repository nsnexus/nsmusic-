'use client';

import { useCallback, useEffect, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Botão do painel: gera de novo, de uma vez, os pedidos pagos que falharam na geração nas
// últimas 24 h (ex.: queda da Kie em 08/12/2026). Ver api/admin/regerar-falhas.
export default function RegerarFalhas() {
  const [total, setTotal] = useState(null);
  const [estado, setEstado] = useState({ rodando: false, msg: '', erro: '' });

  const chamar = useCallback(async (method) => {
    const token = await getAdminAuthToken().catch(() => null);
    const res = await fetch('/api/admin/regerar-falhas', { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `Falha (HTTP ${res.status})`);
    return json;
  }, []);

  const contar = useCallback(async () => {
    try { setTotal((await chamar('GET')).total); } catch { setTotal(null); }
  }, [chamar]);

  useEffect(() => { contar(); }, [contar]);

  const regerar = async () => {
    setEstado({ rodando: true, msg: 'Gerando…', erro: '' });
    try {
      const r = await chamar('POST');
      setEstado({
        rodando: false,
        erro: '',
        msg: `✅ ${r.iniciados} gerando agora${r.falharam ? ` · ❌ ${r.falharam} falharam de novo (${(r.pedidosComFalha || []).join(', ')})` : ''}${r.restantes ? ` · faltam ${r.restantes}: aperte de novo` : ''}.`,
      });
      contar();
    } catch (err) {
      setEstado({ rodando: false, msg: '', erro: err?.message || 'Não consegui gerar.' });
    }
  };

  if (total === 0 && !estado.msg) return null;

  return (
    <div style={{ margin: '0 0 16px', padding: '12px 14px', borderRadius: 10, border: '1px solid #fca5a5', background: '#fef2f2', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
      <span style={{ fontSize: '0.88rem', color: '#7f1d1d' }}>
        <strong>{total ?? '…'} pedido(s) pago(s)</strong> com falha na geração nas últimas 24 h.
        {estado.msg && <span role="status" style={{ display: 'block', marginTop: 4, color: '#14532d' }}>{estado.msg}</span>}
        {estado.erro && <span role="alert" style={{ display: 'block', marginTop: 4, color: '#b91c1c' }}>❌ {estado.erro}</span>}
      </span>
      <button
        type="button"
        onClick={regerar}
        disabled={estado.rodando || !total}
        style={{ padding: '9px 14px', borderRadius: 8, border: 'none', fontWeight: 800, background: estado.rodando || !total ? '#cbd5e1' : '#dc2626', color: '#fff', cursor: estado.rodando || !total ? 'not-allowed' : 'pointer' }}
      >
        {estado.rodando ? 'Gerando…' : '🔁 Gerar de novo todos'}
      </button>
    </div>
  );
}
