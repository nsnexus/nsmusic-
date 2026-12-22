'use client';

import { useState, useEffect } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Pede o mês em partes até não sobrar dia por contar (ver src/lib/vendasTiktok.js).
export function useVendasTiktok(mes) {
  const [estado, setEstado] = useState({ mes: null, dias: {}, erro: '' });

  useEffect(() => {
    if (!mes) return undefined;
    const controller = new AbortController();
    const pedir = async (renovar) => {
      const token = await getAdminAuthToken(renovar);
      return fetch(`/api/admin/tiktok-vendas?mes=${mes}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
      });
    };

    (async () => {
      try {
        let restavam = Infinity;
        for (;;) {
          let res = await pedir(false);
          if (res.status === 401) res = await pedir(true);
          const json = await res.json().catch(() => null);
          if (controller.signal.aborted) return;
          if (!res.ok || !json?.ok) throw new Error(json?.error || 'Não foi possível carregar as vendas.');
          setEstado({ mes, dias: json.dias, erro: '' });
          if (!json.pendentes.length) return;
          // Sem avanço entre duas chamadas: o banco não está respondendo, para aqui.
          if (json.pendentes.length >= restavam) throw new Error('O banco está lento e faltaram dias. Feche e abra de novo.');
          restavam = json.pendentes.length;
        }
      } catch (e) {
        if (controller.signal.aborted) return;
        setEstado((anterior) => ({ mes, dias: anterior.mes === mes ? anterior.dias : {}, erro: e.message }));
      }
    })();

    return () => controller.abort();
  }, [mes]);

  return estado.mes === mes ? estado : { mes, dias: {}, erro: '' };
}
