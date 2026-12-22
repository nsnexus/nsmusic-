'use client';

import { useEffect, useState } from 'react';
import { getAdminAuthToken } from './authClient';

/** Procura contas no servidor enquanto o dono digita (a partir de 3 letras). */
export function useBuscaContas(texto) {
  const [estado, setEstado] = useState({ contas: null, buscando: false, erro: '' });
  const termo = String(texto || '').trim();

  useEffect(() => {
    if (termo.length < 3) { setEstado({ contas: null, buscando: false, erro: '' }); return undefined; }
    const controle = new AbortController();
    setEstado({ contas: null, buscando: true, erro: '' });
    const espera = setTimeout(async () => {
      try {
        const token = await getAdminAuthToken();
        // POST para o e-mail/telefone do cliente não ir na URL.
        const res = await fetch('/api/admin/accounts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ action: 'search', termos: [termo] }),
          signal: controle.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Não consegui buscar as contas.');
        setEstado({ contas: json.users || [], buscando: false, erro: '' });
      } catch (err) {
        if (controle.signal.aborted) return;
        setEstado({ contas: null, buscando: false, erro: err?.message || 'Não consegui buscar as contas.' });
      }
    }, 450);
    return () => { clearTimeout(espera); controle.abort(); };
  }, [termo]);

  return estado;
}
