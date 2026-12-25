'use client';

import React, { useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

const QUEM = {
  bot: ['🤖 Bot', '#dbeafe', '#1e40af'],
  painel: ['👤 Você', '#fef3c7', '#92400e'],
  auto: ['⚙️ Automático', '#e2e8f0', '#334155'],
  cliente: ['🙋 Cliente', '#dcfce7', '#166534'],
};
const TIPOS = {
  ritmo: 'Trocar o ritmo',
  letra: 'Mudar a letra',
  voz: 'Trocar a voz',
  mp3: 'MP3 colocado por você',
  voz: 'Gerada quando a voz do cliente ficou pronta',
  pago_sem_musica: 'Pedido pago que estava sem música',
  falha: 'Refeita depois de uma falha',
};

/** Etiqueta de quem fez a versão e, quando foi o bot, o botão com o que o cliente pediu. */
export default function OrigemVersao({ orderId, origem }) {
  const [aberto, setAberto] = useState(false);
  const [conversa, setConversa] = useState(null);
  const [estado, setEstado] = useState('');
  if (!origem) return null;
  const [rotulo, fundo, cor] = QUEM[origem.por] || ['Origem não registrada', '#f1f5f9', '#64748b'];
  const temInfo = origem.por === 'bot' || Boolean(TIPOS[origem.tipo]);

  const buscarConversa = async () => {
    setEstado('carregando');
    try {
      const token = await getAdminAuthToken();
      const res = await fetch(`/api/admin/atendimento/ajuste?orderId=${encodeURIComponent(orderId)}&txid=${encodeURIComponent(origem.txid)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setConversa(Array.isArray(json.conversa) ? json.conversa : []);
      setEstado('');
    } catch (err) {
      console.warn('[OrigemVersao] Não deu para buscar a conversa:', err?.message);
      setEstado('erro');
    }
  };

  const alternar = () => {
    // Ajuste sem o texto guardado: procura o que o cliente escreveu no chat.
    if (!aberto && origem.txid && !origem.pedido && conversa === null && estado !== 'carregando') buscarConversa();
    setAberto(!aberto);
  };

  return (
    <div style={{ margin: '0 0 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.76rem', fontWeight: 800, padding: '4px 9px', borderRadius: '6px', background: fundo, color: cor }}>{rotulo}</span>
        {temInfo && (
          <button type="button" onClick={alternar} aria-expanded={aberto}
            style={{ minHeight: '36px', padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}>
            ⓘ {aberto ? 'Fechar' : origem.por === 'bot' ? 'O que foi pedido' : 'Detalhe'}
          </button>
        )}
      </div>
      {aberto && (
        <div style={{ marginTop: '8px', padding: '12px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '0.88rem', lineHeight: 1.5, color: '#0f172a', overflowWrap: 'anywhere' }}>
          <strong>{TIPOS[origem.tipo] || 'Ajuste'}</strong>
          {origem.estilo && <div>Ritmo: {origem.estilo}</div>}
          {origem.clima && <div>Clima: {origem.clima}</div>}
          {origem.valor ? <div>Pago: {origem.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</div> : null}
          {origem.pedido && <p style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>“{origem.pedido}”</p>}
          {estado === 'carregando' && <p role="status" style={{ margin: '8px 0 0', color: '#64748b' }}>Buscando a conversa…</p>}
          {estado === 'erro' && <button type="button" onClick={buscarConversa} style={{ marginTop: '8px', padding: '8px 12px', borderRadius: '8px', border: '1px solid #fecaca', background: '#fff', color: '#b91c1c', fontWeight: 700, cursor: 'pointer' }}>Não carregou a conversa. Tentar de novo</button>}
          {conversa?.length > 0 && (
            <>
              <div style={{ marginTop: '8px', color: '#64748b', fontSize: '0.8rem' }}>O cliente escreveu no chat antes de pagar:</div>
              {conversa.map((m, i) => <p key={i} style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>“{m.texto}”</p>)}
            </>
          )}
          {origem.por === 'bot' && !origem.pedido && (conversa === null ? !origem.txid : conversa.length === 0) && !estado && (
            <p style={{ margin: '8px 0 0', color: '#64748b' }}>O texto do cliente não ficou guardado.</p>
          )}
        </div>
      )}
    </div>
  );
}
