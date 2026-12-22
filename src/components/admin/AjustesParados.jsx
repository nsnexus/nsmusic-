'use client';

import { useCallback, useEffect, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Ajustes que o cliente pagou no chat e não viraram versão nova. O cron tenta sozinho 2 vezes; aqui
// aparece o que está parado, o que o cliente pediu e o botão para gravar na hora.
export default function AjustesParados() {
  const [ajustes, setAjustes] = useState([]);
  const [rodando, setRodando] = useState('');
  const [aviso, setAviso] = useState({ ok: true, texto: '' });

  const chamar = useCallback(async (opcoes = {}) => {
    const token = await getAdminAuthToken().catch(() => null);
    const res = await fetch('/api/admin/ajustes-parados', {
      ...opcoes,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `Falha (HTTP ${res.status})`);
    return json;
  }, []);

  const carregar = useCallback(async () => {
    try {
      setAjustes((await chamar()).ajustes || []);
    } catch (err) {
      setAviso({ ok: false, texto: `Ajustes pagos: ${err?.message || 'não consegui carregar.'}` });
    }
  }, [chamar]);

  useEffect(() => { carregar(); }, [carregar]);

  const gravar = async (a) => {
    setRodando(a.txid);
    setAviso({ ok: true, texto: '' });
    try {
      await chamar({ method: 'POST', body: JSON.stringify({ txid: a.txid }) });
      setAviso({ ok: true, texto: `Gravando a nova versão do pedido ${a.pedido}. Leva uns 5 minutos.` });
      await carregar();
    } catch (err) {
      setAviso({ ok: false, texto: err?.message || 'Não consegui gravar.' });
    } finally {
      setRodando('');
    }
  };

  if (!ajustes.length && !aviso.texto) return null;

  return (
    <div style={{ margin: '0 0 16px', padding: '12px 14px', borderRadius: 10, border: '1px solid #fcd34d', background: '#fffbeb' }}>
      {ajustes.length > 0 && <strong style={{ fontSize: '0.9rem', color: '#78350f' }}>{ajustes.length} ajuste(s) pago(s) sem a versão nova</strong>}
      {aviso.texto && <p role={aviso.ok ? 'status' : 'alert'} style={{ margin: '6px 0 0', fontSize: '0.85rem', color: aviso.ok ? '#14532d' : '#b91c1c' }}>{aviso.texto}</p>}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 320, overflowY: 'auto' }}>
        {ajustes.map((a) => (
          <li key={a.txid} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderTop: '1px solid #fde68a', marginTop: 8 }}>
            <span style={{ flex: '1 1 220px', minWidth: 0, fontSize: '0.85rem', color: '#451a03', overflowWrap: 'anywhere' }}>
              <a href={`/admin/pedidos/${encodeURIComponent(a.orderId)}`} style={{ fontWeight: 800, color: '#92400e' }}>{a.pedido}</a> · {a.cliente}
              {a.oQuePediu && <span style={{ display: 'block' }}>{a.oQuePediu}</span>}
              <span style={{ display: 'block', color: '#92400e' }}>
                {a.motivo || (a.automatico ? 'O sistema vai tentar gravar sozinho.' : 'O sistema já tentou 2 vezes e não conseguiu.')}
              </span>
            </span>
            {a.podeRetomar && (
              <button
                type="button"
                onClick={() => gravar(a)}
                disabled={Boolean(rodando)}
                style={{ padding: '9px 14px', borderRadius: 8, border: 'none', fontWeight: 800, background: rodando ? '#cbd5e1' : '#b45309', color: '#fff', cursor: rodando ? 'not-allowed' : 'pointer' }}
              >
                {rodando === a.txid ? 'Gravando…' : 'Gravar agora'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
