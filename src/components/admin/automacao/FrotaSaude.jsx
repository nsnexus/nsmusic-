'use client';

// Peças da aba Frota: interruptor da API oficial, alerta de chip banido e a saúde de cada chip.

import { estilos } from './apiAutomacao';

const NIVEIS = {
  boa: { texto: 'Saudável', cor: '#4ade80' },
  atencao: { texto: 'Atenção', cor: '#fbbf24' },
  ruim: { texto: 'Fraco — perto de ban', cor: '#f87171' },
  banido: { texto: 'Banido', cor: '#ef4444' },
};

export function ApiOficialCard({ apiOficial, ocupado, onSalvar }) {
  if (!apiOficial) return null;
  const { ativa, reserva, configurada } = apiOficial;
  return (
    <div style={{ ...estilos.cartao, display: 'grid', gap: '10px' }}>
      <h2 style={{ margin: 0, fontSize: '16px' }}>API oficial do WhatsApp (Meta)</h2>
      {!configurada && (
        <div style={estilos.aviso}>A API oficial não está configurada no site (token e número da Meta). Com ela desligada aqui, nada muda.</div>
      )}
      <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px', cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={ativa}
          disabled={ocupado}
          onChange={(e) => onSalvar({ ativa: e.target.checked, reserva })}
          style={{ width: '18px', height: '18px', accentColor: '#2563eb' }}
        />
        Usar a API oficial para os avisos
      </label>
      <p style={{ ...estilos.mudo, margin: 0 }}>
        {ativa
          ? 'Ligada: a API oficial manda o link da prévia (música pronta) e o aviso de pagamento. Se ela falhar, os chips mandam no lugar.'
          : 'Desligada: quem manda o link da prévia e o aviso de pagamento são os chips da Evolution (API não oficial).'}
      </p>
      {!ativa && (
        <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={reserva}
            disabled={ocupado}
            onChange={(e) => onSalvar({ ativa, reserva: e.target.checked })}
            style={{ width: '18px', height: '18px', accentColor: '#2563eb' }}
          />
          Usar a oficial só de reserva, quando todos os chips falharem
        </label>
      )}
    </div>
  );
}

export function AlertaBanidos({ chips }) {
  const problemas = (chips || []).filter((c) => c.problema || c.saude?.nivel === 'ruim');
  if (!problemas.length) return null;
  return (
    <div style={{ ...estilos.erro, display: 'grid', gap: '4px' }}>
      <strong>Atenção com {problemas.length === 1 ? 'um chip' : `${problemas.length} chips`}:</strong>
      {problemas.map((c) => (
        <span key={c.id}>
          {c.apelido}{c.numero ? ` (+${c.numero})` : ''}:{' '}
          {c.problema?.tipo === 'banido' ? 'banido pelo WhatsApp' : c.problema?.tipo === 'deslogado' ? 'sessão encerrada pelo WhatsApp (pode ser ban)' : `saúde fraca (${c.saude.nota}/100)`}
        </span>
      ))}
    </div>
  );
}

export function SaudeDoChip({ chip }) {
  const s = chip.saude;
  if (!s) return null;
  const nivel = NIVEIS[s.nivel] || NIVEIS.atencao;
  const t = chip.semana || {};
  return (
    <div style={{ display: 'grid', gap: '6px', padding: '10px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: `1px solid ${nivel.cor}33` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '13px', fontWeight: 800, color: nivel.cor }}>Saúde: {nivel.texto}</span>
        <div aria-hidden="true" style={{ flex: '1 1 120px', height: '6px', borderRadius: '3px', background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
          <div style={{ width: `${s.nota}%`, height: '100%', background: nivel.cor }} />
        </div>
        <span style={{ fontSize: '13px', fontWeight: 700 }}>{s.nota}/100</span>
      </div>
      <div style={{ ...estilos.mudo, display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '12px' }}>
        <span>7 dias:</span>
        <span>{t.enviados || 0} enviados</span>
        <span>{t.entregues || 0} entregues</span>
        <span>{t.lidas || 0} lidas</span>
        <span>{t.respostas || 0} respostas</span>
        <span>{t.falhas || 0} falhas</span>
        <span>{t.quedas || 0} quedas</span>
      </div>
      {s.motivos?.length > 0 && (
        <ul style={{ ...estilos.mudo, margin: 0, paddingLeft: '18px', fontSize: '12px' }}>
          {s.motivos.map((m) => <li key={m}>{m}</li>)}
        </ul>
      )}
    </div>
  );
}
