'use client';

import { useCallback, useEffect, useState } from 'react';

// Painel → Atendimentos: o dono avisa que não há ninguém para atender (saiu ou foi dormir). A Lia para
// de prometer "já te mando" e ensina o cliente a baixar sozinho. Regras em src/lib/ausencia.js.
const botao = { minHeight: 44, padding: '10px 14px', borderRadius: 8, border: '1px solid #D1D5DB', background: '#fff', color: '#111827', cursor: 'pointer', fontSize: 14 };
const campo = { minHeight: 44, boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: '1px solid #D1D5DB', fontSize: 15, fontFamily: 'inherit', background: '#fff', color: '#111827' };
const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

export default function AusenciaAtendente({ authUser }) {
  const [dados, setDados] = useState(null); // { ausencia, fora }
  const [form, setForm] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');

  const pedir = useCallback(async (corpo = null, mensagem = '') => {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      const token = await authUser?.getIdToken?.();
      const res = await fetch(`/api/admin/atendente/treino${corpo ? '' : '?so=ausencia'}`, {
        method: corpo ? 'POST' : 'GET',
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
        body: corpo ? JSON.stringify(corpo) : undefined,
        cache: 'no-store',
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ausencia) throw new Error(d.error || 'Falha ao falar com o servidor.');
      setDados(d);
      setForm({ ligado: d.ausencia.ligado, inicio: d.ausencia.inicio, fim: d.ausencia.fim });
      setAviso(mensagem);
    } catch (e) {
      setErro(e.message);
    } finally {
      setOcupado(false);
    }
  }, [authUser]);

  useEffect(() => { if (authUser) pedir(); }, [authUser, pedir]);

  const fora = Boolean(dados?.fora);
  const manual = dados?.ausencia.manual;
  const mudou = form && dados && ['ligado', 'inicio', 'fim'].some((k) => form[k] !== dados.ausencia[k]);
  const detalhe = manual && Date.parse(manual.ate) > Date.now()
    ? `Marcado por você. Vale até ${hora(manual.ate)} ou até tocar de novo.`
    : dados?.ausencia.ligado ? `Pelo horário: todo dia, das ${dados.ausencia.inicio} às ${dados.ausencia.fim}.` : 'Horário automático desligado.';

  return (
    <section style={{ background: fora ? '#FFFBEB' : '#fff', border: `1px solid ${fora ? '#FCD34D' : '#E5E7EB'}`, borderRadius: 12, padding: '14px', marginBottom: 16, color: '#111827' }}>
      <strong style={{ fontSize: 15 }}>Tem alguém para atender?</strong>
      {!dados && ocupado ? <p style={{ fontSize: 13 }}>Carregando…</p> : null}
      {dados ? (
        <>
          <p role="status" style={{ margin: '6px 0 2px', fontSize: 14.5, fontWeight: 600 }}>{fora ? 'Agora: sem atendente' : 'Agora: atendendo'}</p>
          <p style={{ margin: '0 0 10px', fontSize: 13, color: '#4B5563' }}>{detalhe}</p>
          <button type="button" disabled={ocupado} onClick={() => pedir({ acao: 'marcar_presenca', fora: !fora }, fora ? 'Pronto, você voltou.' : 'Pronto, a Lia vai avisar os clientes.')} style={{ ...botao, width: '100%', maxWidth: 320, border: 0, background: fora ? '#008069' : '#B45309', color: '#fff', fontWeight: 700 }}>
            {fora ? 'Voltei, estou atendendo' : 'Vou sair ou dormir agora'}
          </button>
          <p style={{ margin: '10px 0', fontSize: 13, color: '#4B5563', lineHeight: 1.5 }}>Sem atendente, a Lia continua ajudando. Quando depender de você, ela diz que não tem ninguém no momento, sem falar horário, e ensina o cliente a baixar pelos três pontinhos.</p>
          <div style={{ borderTop: '1px solid #E5E7EB', paddingTop: 10, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'end' }}>
            <label style={{ flex: '1 1 100%', display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, minHeight: 32 }}>
              <input type="checkbox" checked={form.ligado} onChange={(e) => setForm({ ...form, ligado: e.target.checked })} /> Fazer isso sozinha toda noite
            </label>
            <label style={{ fontSize: 13, display: 'grid', gap: 4 }}>Das<input type="time" value={form.inicio} disabled={!form.ligado} onChange={(e) => setForm({ ...form, inicio: e.target.value })} style={campo} /></label>
            <label style={{ fontSize: 13, display: 'grid', gap: 4 }}>Até<input type="time" value={form.fim} disabled={!form.ligado} onChange={(e) => setForm({ ...form, fim: e.target.value })} style={campo} /></label>
            {mudou ? <button type="button" disabled={ocupado} onClick={() => pedir({ acao: 'salvar_ausencia', ...form }, 'Horário salvo.')} style={{ ...botao, border: 0, background: '#008069', color: '#fff', fontWeight: 600 }}>Salvar horário</button> : null}
          </div>
        </>
      ) : null}
      {erro ? <p role="alert" style={{ color: '#B91C1C', fontSize: 13, margin: '8px 0 0' }}>{erro} {!dados ? <button type="button" onClick={() => pedir()} style={botao}>Tentar de novo</button> : null}</p> : null}
      {aviso ? <p style={{ color: '#047857', fontSize: 13, margin: '8px 0 0' }}>{aviso}</p> : null}
    </section>
  );
}
