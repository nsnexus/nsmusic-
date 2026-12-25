'use client';

import React from 'react';

/**
 * "A voz que você gravou é…": sem isto a IA escolhia sozinha e já saiu voz de homem para uma cliente
 * mulher (24/12/2026). Quem diz é o cliente: nunca deduzir pelo nome.
 */
export default function EscolhaGeneroVoz({ valor, aoEscolher, escuro = false, desabilitado = false }) {
  return (
    <fieldset disabled={desabilitado} style={{ border: 'none', margin: '0 0 14px', padding: 0, textAlign: 'center' }}>
      <legend style={{ width: '100%', padding: 0, marginBottom: '8px', fontSize: '0.88rem', fontWeight: 700, color: escuro ? '#f4f4f5' : '#92400e' }}>
        A voz que você gravou é:
      </legend>
      <div style={{ display: 'flex', gap: '10px' }}>
        {[['feminina', 'Feminina'], ['masculina', 'Masculina']].map(([id, rotulo]) => {
          const ativo = valor === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={ativo}
              onClick={() => aoEscolher(id)}
              style={{
                flex: 1, minHeight: '46px', borderRadius: '12px', fontWeight: 700, fontSize: '0.92rem', cursor: 'pointer',
                border: `2px solid ${ativo ? '#059669' : escuro ? '#3f3f46' : '#fcd34d'}`,
                background: ativo ? '#059669' : escuro ? '#27272a' : '#ffffff',
                color: ativo ? '#ffffff' : escuro ? '#f4f4f5' : '#92400e',
              }}
            >
              {ativo ? '✓ ' : ''}{rotulo}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
