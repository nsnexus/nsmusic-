'use client';

// Ícone de PDF ao lado de "Ver a letra de …": gera a letra em A4 e baixa. Em navegador de app
// (Instagram/WhatsApp), onde download por blob costuma falhar, abre o compartilhar do celular.
import { useState } from 'react';
import { FileDown, Loader2 } from 'lucide-react';
import { carregarFontesCarta } from '@/lib/cartaPdf';
import { gerarLetraPdf, nomeArquivoLetra } from '@/lib/letraPdf';
import { isInAppBrowser } from '@/lib/inAppBrowser';

function baixar(blob, nome) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 4000);
}

export default function LetraPdfBotao({ letra, honoree }) {
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');

  const gerar = async (event) => {
    // o botão fica dentro do <summary>: sem isso, o clique também abriria/fecharia a letra
    event.preventDefault();
    event.stopPropagation();
    if (gerando) return;
    setErro(''); setGerando(true);
    try {
      const fontes = await carregarFontesCarta();
      const blob = await gerarLetraPdf({ letra, honoree, fontes });
      const nome = nomeArquivoLetra(honoree);
      const arquivo = typeof File === 'function' ? new File([blob], nome, { type: 'application/pdf' }) : null;
      if (arquivo && isInAppBrowser() && navigator.canShare?.({ files: [arquivo] })) {
        try {
          await navigator.share({ files: [arquivo], title: honoree ? `Letra para ${honoree}` : 'Letra da música' });
        } catch (e) {
          if (e?.name !== 'AbortError') throw e;
        }
        return;
      }
      baixar(blob, nome);
    } catch (e) {
      console.warn('[letra-pdf] falha ao gerar:', e?.message);
      setErro('Não deu para gerar o PDF agora. Tente de novo.');
    } finally {
      setGerando(false);
    }
  };

  if (!letra) return null;
  return (
    <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
      {erro && <span role="alert" style={{ fontSize: '0.72rem', color: '#b91c1c', fontWeight: 600 }}>{erro}</span>}
      <button
        type="button"
        onClick={gerar}
        disabled={gerando}
        aria-label="Baixar a letra em PDF"
        title="Baixar a letra em PDF"
        style={{
          display: 'inline-flex', alignItems: 'center', gap: '4px',
          minHeight: '36px', padding: '6px 10px',
          borderRadius: '10px', border: '1px solid #e9d5ff', background: '#faf5ff',
          color: '#6d28d9', fontWeight: 700, fontSize: '0.78rem', cursor: gerando ? 'wait' : 'pointer',
        }}
      >
        {gerando ? <Loader2 size={16} aria-hidden="true" style={{ animation: 'spin 1s linear infinite' }} /> : <FileDown size={16} aria-hidden="true" />}
        PDF
      </button>
    </span>
  );
}
