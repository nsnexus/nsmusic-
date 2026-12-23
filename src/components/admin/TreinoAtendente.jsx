'use client';

import { useCallback, useState } from 'react';

// Painel → Atendimentos → "Atendente do WhatsApp": nome e jeito dela, conversas recentes para
// corrigir, dúvidas que ela anotou e lições já ensinadas. Usa /api/admin/atendente/treino.

const botao = { padding: '8px 12px', borderRadius: 8, border: '1px solid #D1D5DB', background: '#fff', cursor: 'pointer', fontSize: 13.5 };
const principal = { ...botao, border: 0, background: '#008069', color: '#fff', fontWeight: 600 };
const campo = { width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 8, border: '1px solid #D1D5DB', fontSize: 14, lineHeight: 1.45, fontFamily: 'inherit' };
const rotulo = { fontSize: 13, color: '#374151' };
const titulo = { fontSize: 14.5, margin: '18px 0 8px' };

function FormLicao({ inicio, original, ocupado, aoSalvar, aoCancelar }) {
  const [situacao, setSituacao] = useState(inicio);
  const [resposta, setResposta] = useState('');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, background: '#F0FDF9', border: '1px solid #A7F3D0', borderRadius: 8, padding: 10, margin: '6px 0' }}>
      {original ? <span style={{ fontSize: 12.5, color: '#6B7280' }}>Ela respondeu: “{original.slice(0, 200)}”</span> : null}
      <label style={rotulo}>Quando acontecer isto
        <textarea rows={2} maxLength={400} value={situacao} onChange={(e) => setSituacao(e.target.value)} style={campo} />
      </label>
      <label style={rotulo}>Ela deve responder ou fazer assim
        <textarea rows={3} maxLength={600} value={resposta} onChange={(e) => setResposta(e.target.value)} style={campo} />
      </label>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" disabled={ocupado || !situacao.trim() || !resposta.trim()} onClick={() => aoSalvar(situacao, resposta)} style={principal}>{ocupado ? 'Salvando…' : 'Ensinar'}</button>
        <button type="button" onClick={aoCancelar} style={botao}>Cancelar</button>
      </div>
    </div>
  );
}

export default function TreinoAtendente({ authUser }) {
  const [aberto, setAberto] = useState(false);
  const [dados, setDados] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');
  const [corrigindo, setCorrigindo] = useState('');

  const pedir = useCallback(async (corpo = null) => {
    const token = await authUser?.getIdToken?.();
    const res = await fetch('/api/admin/atendente/treino', {
      method: corpo ? 'POST' : 'GET',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      cache: 'no-store',
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Falha ao falar com o servidor.');
    return d;
  }, [authUser]);

  const executar = async (tarefa, mensagem = '') => {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      await tarefa();
      setAviso(mensagem);
    } catch (e) {
      setErro(e.message);
    } finally {
      setOcupado(false);
    }
  };

  const carregar = () => executar(async () => setDados(await pedir()));
  const alternar = () => {
    if (!aberto) carregar();
    setAberto(!aberto);
  };
  const mudarPersona = (mudanca) => setDados((d) => ({ ...d, persona: { ...d.persona, ...mudanca } }));
  const salvarPersona = () => executar(async () => {
    const { ligada, nome, jeito } = dados.persona;
    const r = await pedir({ acao: 'salvar_persona', ligada, nome, jeito });
    setDados((d) => ({ ...d, persona: r.persona }));
  }, 'Salvo! Já vale na próxima mensagem.');
  const ensinar = (situacao, resposta, duvidaId = '') => executar(async () => {
    const r = await pedir({ acao: 'ensinar', situacao, resposta, duvidaId });
    setDados((d) => ({ ...d, persona: { ...d.persona, licoes: r.persona.licoes }, duvidas: d.duvidas.filter((x) => x.id !== duvidaId) }));
    setCorrigindo('');
  }, 'Aprendido! Já vale na próxima mensagem.');
  const apagarLicao = (id) => executar(async () => {
    const r = await pedir({ acao: 'apagar_licao', id });
    setDados((d) => ({ ...d, persona: { ...d.persona, licoes: r.persona.licoes } }));
  });
  const apagarDuvida = (id) => executar(async () => {
    await pedir({ acao: 'apagar_duvida', id });
    setDados((d) => ({ ...d, duvidas: d.duvidas.filter((x) => x.id !== id) }));
  });

  const p = dados?.persona;
  return (
    <section style={{ background: '#fff', border: '1px solid #E5E7EB', borderRadius: 12, padding: '12px 14px', marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <strong style={{ fontSize: 15 }}>Atendente do WhatsApp</strong>
          <span style={{ fontSize: 13, color: '#6B7280' }}>Quem ela é, o que já aprendeu e as conversas para corrigir</span>
        </div>
        <button type="button" onClick={alternar} style={botao}>{aberto ? 'Fechar' : 'Treinar'}</button>
      </div>
      {erro ? <p role="alert" style={{ color: '#B91C1C', fontSize: 13, margin: '8px 0 0' }}>{erro} {!dados ? <button type="button" onClick={carregar} style={botao}>Tentar de novo</button> : null}</p> : null}
      {aviso ? <p role="status" style={{ color: '#047857', fontSize: 13, margin: '8px 0 0' }}>{aviso}</p> : null}
      {aberto && !dados && ocupado ? <p style={{ fontSize: 13 }}>Carregando…</p> : null}
      {aberto && dados ? (
        <div>
          <h4 style={titulo}>Quem ela é</h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ ...rotulo, display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={p.ligada} onChange={(e) => mudarPersona({ ligada: e.target.checked })} />
              Ligada (desligada, volta o robô antigo de frases prontas)
            </label>
            <label style={rotulo}>Nome<input value={p.nome} maxLength={30} onChange={(e) => mudarPersona({ nome: e.target.value })} style={campo} /></label>
            <label style={rotulo}>Jeito de ser<textarea rows={4} maxLength={1500} value={p.jeito} onChange={(e) => mudarPersona({ jeito: e.target.value })} style={campo} /></label>
            <div><button type="button" onClick={salvarPersona} disabled={ocupado} style={principal}>Salvar</button></div>
          </div>

          <h4 style={titulo}>Dúvidas dela ({dados.duvidas.length})</h4>
          {dados.duvidas.length === 0 ? <p style={{ fontSize: 13, color: '#6B7280', margin: 0 }}>Nenhuma. Quando ela não souber responder, a pergunta aparece aqui.</p> : null}
          {dados.duvidas.map((d) => (
            <div key={d.id} style={{ borderTop: '1px solid #F3F4F6', padding: '8px 0', fontSize: 13.5 }}>
              <div><strong>{d.duvida}</strong></div>
              <div style={{ color: '#6B7280' }}>Cliente: “{d.mensagem}”</div>
              {corrigindo === d.id ? (
                <FormLicao inicio={d.duvida} ocupado={ocupado} aoSalvar={(s, r) => ensinar(s, r, d.id)} aoCancelar={() => setCorrigindo('')} />
              ) : (
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <button type="button" onClick={() => setCorrigindo(d.id)} style={botao}>Ensinar</button>
                  <button type="button" onClick={() => apagarDuvida(d.id)} disabled={ocupado} style={botao}>Dispensar</button>
                </div>
              )}
            </div>
          ))}

          <h4 style={titulo}>Conversas recentes</h4>
          {dados.conversas.length === 0 ? <p style={{ fontSize: 13, color: '#6B7280', margin: 0 }}>Nenhuma conversa ainda.</p> : null}
          {dados.conversas.map((c) => (
            <details key={c.id} style={{ borderTop: '1px solid #F3F4F6', padding: '8px 0' }}>
              <summary style={{ cursor: 'pointer', fontSize: 13.5 }}>{c.contato} · {new Date(c.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                {c.mensagens.map((m, i) => {
                  const chave = `${c.id}:${i}`;
                  const cliente = m.de === 'cliente';
                  const anterior = c.mensagens.slice(0, i).reverse().find((x) => x.de === 'cliente')?.texto || '';
                  return (
                    <div key={chave} style={{ alignSelf: cliente ? 'flex-start' : 'flex-end', maxWidth: '88%' }}>
                      <div style={{ background: cliente ? '#F3F4F6' : '#D9FDD3', borderRadius: 10, padding: '7px 10px', fontSize: 13.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.texto}</div>
                      {!cliente && corrigindo !== chave ? <button type="button" onClick={() => setCorrigindo(chave)} style={{ ...botao, border: 0, padding: '6px 4px', color: '#047857', fontSize: 12.5 }}>Corrigir</button> : null}
                      {corrigindo === chave ? <FormLicao inicio={anterior ? `Cliente diz: ${anterior.slice(0, 300)}` : ''} original={m.texto} ocupado={ocupado} aoSalvar={ensinar} aoCancelar={() => setCorrigindo('')} /> : null}
                    </div>
                  );
                })}
              </div>
            </details>
          ))}

          <h4 style={titulo}>O que ela já aprendeu ({p.licoes.length})</h4>
          {corrigindo === 'nova'
            ? <FormLicao inicio="" ocupado={ocupado} aoSalvar={ensinar} aoCancelar={() => setCorrigindo('')} />
            : <button type="button" onClick={() => setCorrigindo('nova')} style={botao}>Ensinar algo novo</button>}
          {[...p.licoes].reverse().map((l) => (
            <div key={l.id} style={{ borderTop: '1px solid #F3F4F6', padding: '8px 0', fontSize: 13.5, display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ overflowWrap: 'anywhere' }}><div style={{ color: '#6B7280' }}>{l.situacao}</div><div>{l.resposta}</div></div>
              <button type="button" onClick={() => window.confirm('Apagar esta lição?') && apagarLicao(l.id)} disabled={ocupado} style={{ ...botao, alignSelf: 'flex-start' }}>Apagar</button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
