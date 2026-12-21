'use client';

import { useEffect, useState } from 'react';

// Botão "Receber pelo WhatsApp" (17/12/2026). Abre conversa com o chip da frota que atende este
// cliente, já com o código do pedido. Quando o CLIENTE chama primeiro, o aviso da música sai como
// resposta — muito menos risco de o chip ser banido do que o robô escrever primeiro.
// Só aparece quando há chip disponível; sem frota, não mostra nada.
export default function ReceberPeloWhatsapp({ orderId, temMusica }) {
  const [url, setUrl] = useState('');

  useEffect(() => {
    if (!orderId || !temMusica) return undefined;
    const controle = new AbortController();
    fetch(`/api/whatsapp/frota/chip?pedido=${encodeURIComponent(orderId)}`, { signal: controle.signal })
      .then((r) => (r.ok ? r.json() : null))
      // Vai para o chat de suporte do pedido, não direto para o chip (decisão do dono, 21/12/2026):
      // o chat entrega as músicas e, se o cliente precisar de atendimento, ele manda para os chips.
      .then((d) => { if (d?.disponivel) setUrl(`/suporte?pedido=${encodeURIComponent(orderId)}`); })
      .catch(() => {});
    return () => controle.abort();
  }, [orderId, temMusica]);

  if (!url) return null;

  return (
    <div style={{ maxWidth: '520px', margin: '16px auto', padding: '0 16px', textAlign: 'center' }}>
      <a
        href={url}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px',
          padding: '14px 18px', borderRadius: '14px', background: '#25D366', color: '#062e16',
          fontWeight: 800, fontSize: '1rem', textDecoration: 'none', boxShadow: '0 6px 18px rgba(37,211,102,0.35)',
        }}
      >
        <span aria-hidden="true" style={{ fontSize: '1.3rem' }}>📲</span>
        Receber minha música no WhatsApp
      </a>
      <p style={{ margin: '8px 0 0', fontSize: '0.8rem', color: '#94a3b8' }}>
        O suporte te entrega as músicas e, se precisar, chama a nossa equipe no WhatsApp.
      </p>
    </div>
  );
}
