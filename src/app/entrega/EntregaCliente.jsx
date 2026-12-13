'use client';

// A tela de entrega roda só no navegador. Motivo (13/12/2026): quando a página ganhou a prévia do
// link (generateMetadata), ela deixou de ser estática e o servidor da Cloudflare passou a renderizar
// a tela inteira. O bundler da Cloudflare (next-on-pages) troca cada `dynamic(() => import(...))`
// por um identificador `async__chunk_N` que ele nunca define, e a página respondia HTTP 500
// ("ReferenceError: async__chunk_N is not defined"). O WhatsApp descarta a prévia de link com 500.
// Por isso o import fica dentro do useEffect: efeito não roda no servidor, então essa referência
// nunca é avaliada lá. Não troque por next/dynamic nem por import estático do EntregaView.
import { useEffect, useState } from 'react';
import { styles } from './entregaStyles';

function Carregando({ erro, onTentar }) {
  return (
    <div style={{ ...styles.wrapper, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      {erro ? (
        <>
          <p style={{ color: 'var(--text-secondary)', textAlign: 'center' }}>
            Não conseguimos carregar sua página. Verifique a internet e tente de novo.
          </p>
          <button type="button" onClick={onTentar} style={{ marginTop: '16px', padding: '10px 18px', borderRadius: '10px', border: 'none', background: '#6d28d9', color: '#fff', fontWeight: 700 }}>
            Tentar de novo
          </button>
        </>
      ) : (
        <>
          <div style={styles.spinner} />
          <p style={{ marginTop: '20px', color: 'var(--text-secondary)' }}>Carregando sua página de entrega...</p>
        </>
      )}
    </div>
  );
}

export default function EntregaCliente() {
  const [View, setView] = useState(null);
  const [erro, setErro] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let ativo = true;
    setErro(false);
    import('./EntregaView')
      .then(mod => { if (ativo) setView(() => mod.default); })
      .catch(e => {
        console.warn('[entrega] falha ao carregar a tela:', e?.message);
        if (ativo) setErro(true);
      });
    return () => { ativo = false; };
  }, [tentativa]);

  if (!View) return <Carregando erro={erro} onTentar={() => setTentativa(t => t + 1)} />;
  return <View />;
}
