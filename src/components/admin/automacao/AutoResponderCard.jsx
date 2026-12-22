'use client';

import { useState } from 'react';
import { estilos } from './apiAutomacao';

// Endereço para colar no app AutoResponder ("Connect your web server").
export default function AutoResponderCard({ url }) {
  const [aviso, setAviso] = useState('');
  if (!url) return null;

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setAviso('Endereço copiado.');
    } catch (e) {
      setAviso('Não deu para copiar. Segure o dedo no endereço e copie.');
    }
  };

  return (
    <div style={estilos.cartao}>
      <h2 style={{ margin: '0 0 6px', fontSize: '16px' }}>AutoResponder (app no celular)</h2>
      <p style={{ ...estilos.mudo, margin: '0 0 10px' }}>
        Cole este endereço na regra do app, em Connect your web server. Não mande para ninguém. Um celular com o AutoResponder não pode estar conectado também como chip aqui: o cliente receberia duas respostas.
      </p>
      <label htmlFor="url-autoresponder" style={estilos.rotulo}>Endereço</label>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <input id="url-autoresponder" readOnly value={url} onFocus={(e) => e.target.select()} style={{ ...estilos.campo, flex: '1 1 220px' }} />
        <button type="button" style={estilos.botaoPrimario} onClick={copiar}>Copiar</button>
      </div>
      {aviso && <p role="status" style={{ ...estilos.mudo, margin: '8px 0 0' }}>{aviso}</p>}
    </div>
  );
}
