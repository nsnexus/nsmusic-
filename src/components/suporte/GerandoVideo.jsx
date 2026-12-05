'use client';

import { useEffect } from 'react';

// Aviso que trava o chat enquanto o vídeo é montado no aparelho do cliente (05/12/2026). O vídeo é
// renderizado por esta aba: se o cliente sair, bloquear o celular ou trocar de app, o navegador
// pausa a página e o vídeo para. Por isso não tem botão de fechar, pede para não sair, avisa antes de
// fechar a aba e tenta manter a tela acesa.
export default function GerandoVideo({ percent = 0, etapa = 'fotos', atual = 0, total = 0 }) {
  useEffect(() => {
    const segurar = (e) => { e.preventDefault(); e.returnValue = ''; return ''; };
    window.addEventListener('beforeunload', segurar);
    let trava = null;
    let ativo = true;
    const pedirTelaAcesa = async () => {
      try {
        if (ativo && document.visibilityState === 'visible' && navigator.wakeLock?.request) trava = await navigator.wakeLock.request('screen');
      } catch (_) { /* navegador sem suporte: segue sem */ }
    };
    pedirTelaAcesa();
    // A trava cai quando a aba some; volta ao reabrir.
    document.addEventListener('visibilitychange', pedirTelaAcesa);
    return () => {
      ativo = false;
      window.removeEventListener('beforeunload', segurar);
      document.removeEventListener('visibilitychange', pedirTelaAcesa);
      try { trava?.release(); } catch (_) { /* já liberada */ }
    };
  }, []);

  const p = Math.max(0, Math.min(100, Math.round(percent)));
  const fase = etapa === 'fotos'
    ? (total ? `Enviando as fotos… ${Math.min(atual, total)} de ${total}` : 'Enviando as fotos…')
    : etapa === 'video' ? 'Montando o vídeo com a sua música…' : 'Finalizando…';

  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="sup-video-titulo" aria-describedby="sup-video-aviso"
      style={{ position: 'absolute', inset: 0, zIndex: 30, background: 'rgba(11,20,26,.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 340, background: '#fff', borderRadius: 16, padding: '24px 20px', textAlign: 'center', boxShadow: '0 12px 40px rgba(0,0,0,.3)' }}>
        <style>{'@keyframes supGiraV{to{transform:rotate(360deg)}}'}</style>
        <div aria-hidden="true" style={{ width: 54, height: 54, margin: '0 auto 14px', borderRadius: '50%', border: '5px solid #D9FDD3', borderTopColor: '#00A884', animation: 'supGiraV 1s linear infinite' }} />
        <h2 id="sup-video-titulo" style={{ margin: '0 0 6px', fontSize: 18, color: '#111B21', fontFamily: 'inherit' }}>Fazendo seu vídeo 🎬</h2>
        <p style={{ margin: '0 0 12px', color: '#54656F', fontSize: 14 }}>{fase}</p>
        <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} aria-label="Progresso do vídeo"
          style={{ height: 10, borderRadius: 5, background: '#E9EDEF', overflow: 'hidden', marginBottom: 6 }}>
          <div style={{ width: `${p}%`, height: '100%', background: '#00A884', transition: 'width .4s ease' }} />
        </div>
        <p style={{ margin: '0 0 14px', color: '#8696A0', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>{p}%</p>
        <p id="sup-video-aviso" style={{ margin: 0, background: '#FFF3C4', color: '#5B4500', fontSize: 13.5, lineHeight: 1.45, borderRadius: 10, padding: '10px 12px', fontWeight: 600 }}>
          ⚠️ Não saia desta tela, não troque de aplicativo e não bloqueie o celular enquanto eu faço o seu vídeo. Se sair, o vídeo para e é preciso começar de novo.
        </p>
      </div>
    </div>
  );
}
