'use client';

import { useEffect } from 'react';

// Enquanto uma nova versão (ajuste pago, nova geração) grava, a página do pedido se atualiza
// sozinha: cada leitura de /api/orders/[id] também puxa o resultado do provedor no servidor
// (src/lib/puxarGeracao.js). Quem chega pelo link do WhatsApp do ajuste vê a música nova aparecer
// sem recarregar (08/12/2026). Até 12 minutos; limpa o timer ao sair.
const INTERVALO_MS = 15000;
const MAX_TENTATIVAS = 48;

export function useNovaVersaoGravando({ orderId, gravando, setOrder }) {
  useEffect(() => {
    if (!orderId || !gravando) return undefined;
    let ativo = true;
    let tentativas = 0;
    const id = setInterval(async () => {
      tentativas += 1;
      if (tentativas > MAX_TENTATIVAS) { clearInterval(id); return; }
      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (ativo && json?.order && !json.order.gerandoNovaVersao) {
          setOrder(json.order);
          clearInterval(id);
        }
      } catch (_) { /* rede instável: tenta de novo no próximo intervalo */ }
    }, INTERVALO_MS);
    return () => { ativo = false; clearInterval(id); };
  }, [orderId, gravando, setOrder]);
}
