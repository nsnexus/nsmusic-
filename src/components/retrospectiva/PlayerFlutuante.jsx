'use client';

import { Play, Pause } from 'lucide-react';

// Player fixo no rodapé, sempre à mão. Antes o único botão de play ficava na capa e sumia ao rolar.
export default function PlayerFlutuante({ tocando, onToggle, visivel }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`rt-player${visivel ? ' rt-player-on' : ''}`}
      aria-label={tocando ? 'Pausar a música' : 'Tocar a música'}
      tabIndex={visivel ? 0 : -1}
    >
      <span className="rt-player-icone">
        {tocando ? <Pause size={15} aria-hidden="true" /> : <Play size={15} style={{ marginLeft: '2px' }} aria-hidden="true" />}
      </span>
      <span className={`rt-eq${tocando ? ' rt-eq-on' : ''}`} aria-hidden="true">
        <i /><i /><i /><i />
      </span>
      <span className="rt-player-texto">{tocando ? 'Tocando nossa música' : 'Tocar nossa música'}</span>
    </button>
  );
}
