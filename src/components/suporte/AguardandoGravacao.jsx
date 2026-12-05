'use client';

import { useEffect, useState } from 'react';

// Aviso por cima do chat enquanto a nova versão (ajuste pago) grava: o cliente vê que está andando
// e não sai achando que o bot "não fez nada" (05/12/2026). O acompanhamento continua em useAguardar;
// fechar o aviso não para nada.
export default function AguardandoGravacao({ onFechar }) {
  const [segundos, setSegundos] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSegundos((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const mm = Math.floor(segundos / 60);
  const ss = String(segundos % 60).padStart(2, '0');
  const fase = segundos < 60 ? 'Preparando o estúdio…' : segundos < 150 ? 'Gravando a voz com a letra nova…' : 'Finalizando a mixagem…';

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sup-gravando-titulo"
      style={{ position: 'absolute', inset: 0, zIndex: 20, background: 'rgba(11,20,26,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 340, background: '#fff', borderRadius: 16, padding: '24px 20px', textAlign: 'center', boxShadow: '0 12px 40px rgba(0,0,0,.3)' }}>
        <style>{'@keyframes supGira{to{transform:rotate(360deg)}}'}</style>
        <div aria-hidden="true" style={{ width: 54, height: 54, margin: '0 auto 14px', borderRadius: '50%', border: '5px solid #D9FDD3', borderTopColor: '#00A884', animation: 'supGira 1s linear infinite' }} />
        <h2 id="sup-gravando-titulo" style={{ margin: '0 0 6px', fontSize: 18, color: '#111B21', fontFamily: 'inherit' }}>Gravando sua nova versão 🎶</h2>
        <p style={{ margin: '0 0 4px', color: '#54656F', fontSize: 14 }}>{fase}</p>
        <p style={{ margin: '0 0 14px', color: '#8696A0', fontSize: 13 }} aria-live="off">{mm}:{ss} · costuma levar de 2 a 4 minutos</p>
        <p style={{ margin: '0 0 16px', color: '#54656F', fontSize: 13, lineHeight: 1.45 }}>
          Pode deixar esta tela aberta. Se fechar, a música nova aparece também na página da sua música.
        </p>
        <button type="button" onClick={onFechar}
          style={{ width: '100%', minHeight: 44, borderRadius: 22, border: '1px solid #00A884', background: '#fff', color: '#008069', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
          Continuar conversando
        </button>
      </div>
    </div>
  );
}
