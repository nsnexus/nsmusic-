'use client';

// Tela de erro de qualquer página (antes: tela branca "Application error: a client-side exception
// has occurred", sem pista nenhuma — 12/12/2026, cliente que não abria o pedido no celular). Mostra
// o que fazer e o código do erro, para o print do cliente dizer ao suporte onde quebrou.
import { useEffect } from 'react';

export default function ErroDaPagina({ error, reset }) {
  useEffect(() => {
    console.error('[erro da página]', error);
  }, [error]);

  const codigo = `${error?.name || 'Erro'}: ${String(error?.message || '').slice(0, 160)}${error?.digest ? ` (${error.digest})` : ''}`;

  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', background: '#f8f7ff', fontFamily: 'var(--font-family-body, system-ui, sans-serif)' }}>
      <div style={{ maxWidth: '420px', width: '100%', background: '#fff', borderRadius: '18px', padding: '24px', boxShadow: '0 10px 30px rgba(76, 29, 149, 0.12)', textAlign: 'center' }}>
        <div style={{ fontSize: '2.2rem' }} aria-hidden="true">🎵</div>
        <h1 style={{ fontSize: '1.25rem', margin: '8px 0', color: '#1f1147' }}>Ops, a página não carregou direito</h1>
        <p style={{ color: '#4b5563', lineHeight: 1.5, margin: '0 0 16px' }}>
          Sua música continua guardada. Toque em <strong>Tentar de novo</strong>. Se você abriu pelo WhatsApp, toque nos
          <strong> 3 pontinhos (⋮)</strong> no canto de cima e escolha <strong>Abrir no navegador</strong>.
        </p>
        <button type="button" onClick={() => reset()}
          style={{ width: '100%', padding: '14px', borderRadius: '12px', border: 'none', background: '#7c3aed', color: '#fff', fontWeight: 800, fontSize: '1rem', cursor: 'pointer' }}>
          Tentar de novo
        </button>
        <a href="/suporte" style={{ display: 'block', marginTop: '12px', color: '#6d28d9', fontWeight: 700 }}>Falar com o suporte</a>
        <p style={{ marginTop: '18px', fontSize: '0.72rem', color: '#9ca3af', wordBreak: 'break-word' }}>Código para o suporte: {codigo}</p>
      </div>
    </main>
  );
}
