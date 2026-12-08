'use client';

import { useRef, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Painel do pedido: subir à mão o MP3 da música (quando a gerada sumiu ou o link expirou e o dono
// tem o arquivo). Vira a versão ativa; as anteriores ficam no histórico. Ver api/admin/musica-manual.
export default function MusicaManual({ orderId, onEnviada }) {
  const input = useRef(null);
  const [arquivo, setArquivo] = useState(null);
  const [estado, setEstado] = useState({ enviando: false, erro: '', ok: false });

  const enviar = async () => {
    if (!arquivo) return;
    setEstado({ enviando: true, erro: '', ok: false });
    try {
      const token = await getAdminAuthToken().catch(() => null);
      const res = await fetch(`/api/admin/musica-manual?orderId=${encodeURIComponent(orderId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/mpeg', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: arquivo,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `Falha (HTTP ${res.status})`);
      setEstado({ enviando: false, erro: '', ok: true });
      setArquivo(null);
      if (input.current) input.current.value = '';
      onEnviada?.();
    } catch (err) {
      setEstado({ enviando: false, erro: err?.message || 'Não consegui enviar.', ok: false });
    }
  };

  return (
    <div style={{ marginTop: 18, padding: '14px', borderRadius: 10, border: '1px dashed #94a3b8', background: '#f8fafc' }}>
      <p style={{ margin: '0 0 4px', fontWeight: 800, color: '#0f172a', fontSize: '0.95rem' }}>⬆️ Inserir música manualmente</p>
      <p style={{ margin: '0 0 10px', color: '#64748b', fontSize: '0.8rem', lineHeight: 1.4 }}>
        Envie o MP3 (até 25 MB). Ele vira a versão ativa do pedido e fica salvo de vez; as versões anteriores continuam no histórico. Depois, use o botão de mandar no WhatsApp do cliente.
      </p>
      <label htmlFor="musica-manual-arquivo" style={{ display: 'block', fontSize: '0.8rem', color: '#334155', marginBottom: 6 }}>Arquivo MP3</label>
      <input
        id="musica-manual-arquivo"
        ref={input}
        type="file"
        accept="audio/mpeg,.mp3"
        onChange={(e) => { setArquivo(e.target.files?.[0] || null); setEstado({ enviando: false, erro: '', ok: false }); }}
        style={{ display: 'block', marginBottom: 10, fontSize: '0.85rem' }}
      />
      <button
        type="button"
        onClick={enviar}
        disabled={!arquivo || estado.enviando}
        style={{ padding: '10px 16px', borderRadius: 8, border: 'none', fontWeight: 800, cursor: arquivo && !estado.enviando ? 'pointer' : 'not-allowed', background: arquivo ? '#7c3aed' : '#cbd5e1', color: '#fff' }}
      >
        {estado.enviando ? 'Enviando…' : 'Enviar e usar no pedido'}
      </button>
      {estado.ok && <p role="status" style={{ margin: '8px 0 0', color: '#15803d', fontSize: '0.85rem', fontWeight: 700 }}>✅ Música inserida e ativa no pedido.</p>}
      {estado.erro && <p role="alert" style={{ margin: '8px 0 0', color: '#b91c1c', fontSize: '0.85rem' }}>❌ {estado.erro}</p>}
    </div>
  );
}
