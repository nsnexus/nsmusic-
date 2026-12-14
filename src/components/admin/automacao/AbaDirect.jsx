'use client';

import { useState, useEffect, useCallback } from 'react';
import { chamarAdmin, formatarData, estilos } from './apiAutomacao';

const ROTA = '/api/admin/instagram/dm';

const RESULTADO = {
  respondida: { texto: 'respondida', cor: '#4ade80' },
  responderia: { texto: 'responderia (teste)', cor: '#93c5fd' },
  falhou: { texto: 'falhou', cor: '#f87171' },
};

function Interruptor({ rotulo, ligado, ocupado, onChange }) {
  return (
    <label style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '15px', fontWeight: 700, color: '#f8fafc', cursor: 'pointer' }}>
      <input type="checkbox" checked={ligado} disabled={ocupado} onChange={(e) => onChange(e.target.checked)} style={{ width: '20px', height: '20px', accentColor: '#22c55e' }} />
      {rotulo}
      <span style={{ fontSize: '12px', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', background: ligado ? 'rgba(34,197,94,0.18)' : 'rgba(239,68,68,0.18)', color: ligado ? '#4ade80' : '#f87171' }}>
        {ligado ? 'LIGADO' : 'DESLIGADO'}
      </span>
    </label>
  );
}

export default function AbaDirect() {
  const [dados, setDados] = useState(null);
  const [mensagem, setMensagem] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [teste, setTeste] = useState(null);

  const aplicar = (d) => { setDados(d); setMensagem(d.config.mensagem); };

  const carregar = useCallback(async () => {
    const r = await chamarAdmin(ROTA);
    if (r.ok) { aplicar(r.data); setErro(''); } else setErro(r.error);
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const enviar = async (body, msgOk = '') => {
    setOcupado(true); setErro(''); setAviso('');
    const r = await chamarAdmin(ROTA, { method: 'POST', body });
    setOcupado(false);
    if (!r.ok) { setErro(r.error); return null; }
    aplicar(r.data);
    if (msgOk) setAviso(msgOk);
    return r.data;
  };

  const testar = async () => {
    setTeste(null);
    const d = await enviar({ action: 'testar' });
    if (d) setTeste(d.resultado);
  };

  if (!dados && !erro) return <p style={estilos.mudo}>Carregando...</p>;
  if (!dados) return <div style={estilos.erro}>{erro}</div>;

  const { config } = dados;
  const mudou = mensagem.trim() !== config.mensagem;

  return (
    <div style={{ display: 'grid', gap: '14px', maxWidth: '760px' }}>
      <div style={estilos.cartao}>
        <h2 style={{ margin: '0 0 6px', fontSize: '16px' }}>Resposta automática no Direct</h2>
        <p style={{ ...estilos.mudo, margin: '0 0 12px' }}>
          Quando alguém mandar mensagem no Direct do Instagram ou no Messenger da Página, o robô responde uma vez com o link do site e o seu WhatsApp. Ele não atende pela DM. Se você (ou o robô) já respondeu aquela conversa nas últimas 24 horas, ele fica quieto. Confere as mensagens a cada 15 minutos.
        </p>
        {!dados.temToken && <div style={{ ...estilos.aviso, marginBottom: '12px' }}>Ainda não há token da Meta salvo. Configure na aba Conexão.</div>}
        {dados.faltando?.length > 0 && (
          <div style={{ ...estilos.aviso, marginBottom: '12px' }}>
            O token não tem estas permissões: <strong>{dados.faltando.join(', ')}</strong>. Sem elas a Meta não deixa ler nem responder as mensagens.
          </div>
        )}
        <div style={{ display: 'grid', gap: '12px' }}>
          <Interruptor rotulo="Direct do Instagram" ligado={config.instagramLigado} ocupado={ocupado} onChange={(v) => enviar({ action: 'salvar', instagramLigado: v })} />
          <Interruptor rotulo="Messenger do Facebook" ligado={config.facebookLigado} ocupado={ocupado} onChange={(v) => enviar({ action: 'salvar', facebookLigado: v })} />
        </div>
        <p style={{ ...estilos.mudo, margin: '10px 0 0' }}>Só responde mensagens que chegarem depois de ligar.</p>
      </div>

      <div style={estilos.cartao}>
        <label htmlFor="dm-mensagem" style={estilos.rotulo}>Mensagem enviada</label>
        <textarea id="dm-mensagem" value={mensagem} onChange={(e) => setMensagem(e.target.value)} rows={8} maxLength={900} style={{ ...estilos.campo, resize: 'vertical' }} />
        <p style={{ ...estilos.mudo, margin: '6px 0 10px' }}>
          <code>{'{site}'}</code> vira o link do site, <code>{'{whatsapp}'}</code> o WhatsApp de suporte (configurado no painel) e <code>{'{preco}'}</code> o preço da música.
        </p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" style={estilos.botaoPrimario} disabled={ocupado || !mudou} onClick={() => enviar({ action: 'salvar', mensagem }, 'Mensagem salva.')}>Salvar mensagem</button>
          <button type="button" style={estilos.botao} disabled={ocupado} onClick={() => setMensagem(dados.mensagemPadrao)}>Voltar ao texto padrão</button>
        </div>
        <div style={{ marginTop: '12px' }}>
          <span style={estilos.rotulo}>Como o cliente recebe</span>
          <div style={{ whiteSpace: 'pre-wrap', background: '#0a0f1a', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '10px', padding: '12px', fontSize: '14px', lineHeight: 1.45 }}>{dados.previa}</div>
        </div>
      </div>

      <div style={estilos.cartao}>
        <h2 style={{ margin: '0 0 6px', fontSize: '16px' }}>Testar</h2>
        <p style={{ ...estilos.mudo, margin: '0 0 12px' }}>
          &quot;Testar agora&quot; não envia nada: só mostra quem receberia a mensagem, olhando as últimas 24 horas. &quot;Responder agora&quot; envia de verdade (só nas redes ligadas).
        </p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" style={estilos.botao} disabled={ocupado} onClick={testar}>{ocupado ? 'Aguarde...' : 'Testar agora'}</button>
          <button type="button" style={estilos.botao} disabled={ocupado || !(config.instagramLigado || config.facebookLigado)} onClick={() => enviar({ action: 'rodar' }, 'Passada concluída.')}>Responder agora</button>
        </div>
        {teste && (
          <div style={{ marginTop: '12px', fontSize: '13px' }}>
            {teste.avisos?.map((a) => <div key={a} style={{ ...estilos.aviso, marginBottom: '8px' }}>{a}</div>)}
            {teste.acoes?.length ? `${teste.acoes.length} conversa(s) receberiam a mensagem.` : 'Nenhuma conversa receberia a mensagem agora.'}
          </div>
        )}
        {aviso && <div style={{ ...estilos.sucesso, marginTop: '12px' }}>{aviso}</div>}
        {erro && <div style={{ ...estilos.erro, marginTop: '12px' }}>{erro}</div>}
      </div>

      <div style={estilos.cartao}>
        <h2 style={{ margin: '0 0 10px', fontSize: '16px' }}>Últimas respostas</h2>
        {dados.ultimaExecucao?.avisos?.length > 0 && dados.ultimaExecucao.avisos.map((a) => <div key={a} style={{ ...estilos.aviso, marginBottom: '8px' }}>{a}</div>)}
        {(!dados.historico || dados.historico.length === 0) ? (
          <p style={{ ...estilos.mudo, margin: 0 }}>Nenhuma resposta ainda.</p>
        ) : (
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '8px', fontSize: '13px' }}>
            {dados.historico.map((a, i) => {
              const r = RESULTADO[a.resultado] || { texto: a.resultado, cor: '#cbd5e1' };
              return (
                <li key={`${a.em}-${i}`} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <span style={{ color: '#94a3b8' }}>{formatarData(a.em)}</span>
                  <span>{a.rede === 'instagram' ? 'Instagram' : 'Facebook'}{a.usuario ? ` · ${a.usuario}` : ''}</span>
                  <span style={{ color: r.cor }}>{r.texto}{a.erro ? ` — ${a.erro}` : ''}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
