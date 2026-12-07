'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { onAuthStateChanged, auth, getAdminAuthToken } from '@/lib/authClient';

// Notas fiscais (NFS-e Padrão Nacional): configuração fiscal, saúde do emissor da VPS e a fila.
// A rota /api/admin/nfse exige admin no servidor; a checagem aqui é só para redirecionar.

const STATUS = {
  PENDENTE: { cor: '#b45309', fundo: '#fef3c7', texto: 'Na fila' },
  EMITINDO: { cor: '#1d4ed8', fundo: '#dbeafe', texto: 'Emitindo' },
  EMITIDA: { cor: '#15803d', fundo: '#dcfce7', texto: 'Emitida' },
  ERRO: { cor: '#b91c1c', fundo: '#fee2e2', texto: 'Erro' },
  IGNORADA: { cor: '#475569', fundo: '#e2e8f0', texto: 'Ignorada' },
  CANCELADA: { cor: '#475569', fundo: '#e2e8f0', texto: 'Cancelada' },
};

const CAMPOS = [
  { k: 'cnpj', rotulo: 'CNPJ', dica: 'Só números, o mesmo do certificado digital.' },
  { k: 'inscricao_municipal', rotulo: 'Inscrição municipal', dica: 'Opcional. Peça ao contador se a prefeitura exige.' },
  { k: 'codigo_municipio', rotulo: 'Código IBGE do município', dica: 'Parauapebas-PA = 1505536.' },
  { k: 'codigo_tributacao_nacional', rotulo: 'Código de tributação nacional (cTribNac)', dica: '6 dígitos, definido com o contador (item da lista de serviços).' },
  { k: 'codigo_tributacao_municipal', rotulo: 'Código de tributação municipal', dica: 'Opcional, 3 dígitos.' },
  { k: 'codigo_nbs', rotulo: 'Código NBS', dica: 'Opcional, 9 dígitos.' },
  { k: 'percentual_tributos_sn', rotulo: '% aproximado de tributos (Simples)', dica: 'Opcional (Lei 12.741). Vazio = não informar.' },
  { k: 'atraso_minutos', rotulo: 'Espera antes de emitir (minutos)', dica: 'Se o cliente não responder ao pop-up do CPF, a nota sai sem CPF depois deste tempo. Quem responde recebe na hora.' },
];

const fmtData = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const fmtValor = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function NotasFiscaisAdmin() {
  const router = useRouter();
  const [autorizado, setAutorizado] = useState(false);
  const [dados, setDados] = useState(null);
  const [form, setForm] = useState({});
  const [filtro, setFiltro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      if (!u) router.push('/admin/login');
      else setAutorizado(true);
    }, () => router.push('/admin/login'));
    return () => unsubscribe();
  }, [router]);

  const chamar = useCallback(async (url, opcoes = {}) => {
    const token = await getAdminAuthToken();
    const res = await fetch(url, { ...opcoes, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opcoes.headers || {}) }, cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `Erro ${res.status}`);
    return json;
  }, []);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const d = await chamar(`/api/admin/nfse${filtro ? `?status=${filtro}` : ''}`);
      setDados(d);
      setForm((f) => (Object.keys(f).length ? f : Object.fromEntries(CAMPOS.map((c) => [c.k, d.config?.[c.k] ?? '']).concat([['descricao_servico', d.config?.descricao_servico || '']]))));
    } catch (e) {
      setMsg({ erro: true, texto: e.message });
    } finally {
      setCarregando(false);
    }
  }, [chamar, filtro]);

  useEffect(() => { if (autorizado) carregar(); }, [autorizado, carregar]);

  const salvar = async (extra = {}) => {
    setSalvando(true);
    setMsg(null);
    try {
      await chamar('/api/admin/nfse', { method: 'POST', body: JSON.stringify({ acao: 'salvar_config', config: { ...form, ...extra } }) });
      setMsg({ texto: 'Configuração salva.' });
      await carregar();
    } catch (e) {
      setMsg({ erro: true, texto: e.message });
    } finally {
      setSalvando(false);
    }
  };

  const acaoNota = async (acao, id) => {
    if (acao === 'ignorar' && !window.confirm('Marcar esta venda como sem nota? Use só para teste ou cortesia.')) return;
    try {
      await chamar('/api/admin/nfse', { method: 'POST', body: JSON.stringify({ acao, id }) });
      await carregar();
    } catch (e) {
      setMsg({ erro: true, texto: e.message });
    }
  };

  const baixarXml = async (id) => {
    try {
      const token = await getAdminAuthToken();
      const res = await fetch(`/api/admin/nfse?xml=${id}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new Error('XML não encontrado.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `NFSe-${id}.xml`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMsg({ erro: true, texto: e.message });
    }
  };

  if (!autorizado) return null;
  const c = dados?.config || {};
  const vistoHaMin = c.emissor_visto_em ? Math.round((Date.now() - new Date(c.emissor_visto_em).getTime()) / 60000) : null;
  const emissorVivo = vistoHaMin !== null && vistoHaMin <= 5;

  return (
    <main style={{ maxWidth: 1100, margin: '0 auto', padding: '24px 16px 60px', fontFamily: 'var(--font-family-body)', color: '#0f172a' }}>
      <Link href="/admin" style={{ fontSize: '0.85rem', color: '#7c3aed' }}>← Voltar ao painel</Link>
      <h1 style={{ fontFamily: 'var(--font-family-title)', fontSize: '1.6rem', margin: '10px 0 4px' }}>🧾 Notas fiscais</h1>
      <p style={{ color: '#64748b', margin: '0 0 20px', fontSize: '0.9rem' }}>NFS-e do Emissor Nacional, emitida automaticamente para cada venda paga pelo emissor da VPS.</p>

      {msg && <p role="status" style={{ padding: '10px 12px', borderRadius: 10, background: msg.erro ? '#fee2e2' : '#dcfce7', color: msg.erro ? '#b91c1c' : '#15803d', fontWeight: 600 }}>{msg.texto}</p>}

      <section style={estilo.card}>
        <h2 style={estilo.h2}>Emissor da VPS</h2>
        <p style={{ margin: 0, fontWeight: 700, color: emissorVivo ? '#15803d' : '#b91c1c' }}>
          {vistoHaMin === null ? '⚪ Ainda não se conectou (instale o emissor na VPS)' : emissorVivo ? `🟢 Funcionando · visto há ${vistoHaMin} min` : `🔴 Parado · visto pela última vez há ${vistoHaMin} min`}
        </p>
        {c.emissor_ambiente && <p style={estilo.miudo}>Ambiente: <strong>{c.emissor_ambiente === 'producao' ? 'PRODUÇÃO (notas valem)' : 'HOMOLOGAÇÃO (teste, fila parada)'}</strong></p>}
        {c.emissor_mensagem && <p style={estilo.miudo}>{c.emissor_mensagem}</p>}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
          <strong>Emissão automática: {c.ativo ? '✅ LIGADA' : '⏸️ desligada'}</strong>
          <button type="button" style={c.ativo ? estilo.botaoSec : estilo.botao} disabled={salvando} onClick={() => {
            if (!c.ativo && !window.confirm('Ligar a emissão automática? A partir de agora toda venda paga gera nota fiscal (vendas antigas não).')) return;
            salvar({ ativo: !c.ativo });
          }}>{c.ativo ? 'Desligar' : 'Ligar emissão'}</button>
          {c.emitir_desde && <span style={estilo.miudo}>Vendas a partir de {fmtData(c.emitir_desde)}</span>}
        </div>
      </section>

      <section style={estilo.card}>
        <h2 style={estilo.h2}>Dados fiscais</h2>
        <p style={estilo.miudo}>Regime: Simples Nacional — ME/EPP, tributos apurados pelo Simples. Confira os códigos com o contador antes de ligar.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginTop: 10 }}>
          {CAMPOS.map((f) => (
            <label key={f.k} style={estilo.campo}>
              <span style={{ fontWeight: 700, fontSize: '0.82rem' }}>{f.rotulo}</span>
              <input value={form[f.k] ?? ''} onChange={(e) => setForm({ ...form, [f.k]: e.target.value })} style={estilo.input} />
              <small style={{ color: '#64748b' }}>{f.dica}</small>
            </label>
          ))}
        </div>
        <label style={{ ...estilo.campo, marginTop: 12 }}>
          <span style={{ fontWeight: 700, fontSize: '0.82rem' }}>Descrição do serviço na nota</span>
          <textarea rows={2} value={form.descricao_servico ?? ''} onChange={(e) => setForm({ ...form, descricao_servico: e.target.value })} style={estilo.input} />
          <small style={{ color: '#64748b' }}>O número do pedido é acrescentado no fim automaticamente.</small>
        </label>
        <button type="button" style={{ ...estilo.botao, marginTop: 12 }} disabled={salvando} onClick={() => salvar()}>{salvando ? 'Salvando…' : 'Salvar dados fiscais'}</button>
      </section>

      <section style={estilo.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 style={{ ...estilo.h2, margin: 0 }}>Notas ({dados?.resumo?.pendentes || 0} na fila · {dados?.resumo?.comErro || 0} com erro)</h2>
          <div style={{ display: 'flex', gap: 8 }}>
            <label style={{ fontSize: '0.82rem' }}>
              <span style={{ marginRight: 6 }}>Filtrar</span>
              <select value={filtro} onChange={(e) => setFiltro(e.target.value)} style={estilo.input}>
                <option value="">Todas</option>
                {Object.entries(STATUS).map(([k, s]) => <option key={k} value={k}>{s.texto}</option>)}
              </select>
            </label>
            <button type="button" style={estilo.botaoSec} onClick={carregar} disabled={carregando}>{carregando ? '…' : 'Atualizar'}</button>
          </div>
        </div>
        <div style={{ overflowX: 'auto', marginTop: 12 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: '#64748b' }}>
                {['Criada', 'Pedido', 'Valor', 'Situação', 'Nº NFS-e', 'Tomador', 'Detalhe', ''].map((h) => <th key={h} style={estilo.th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {(dados?.notas || []).map((n) => {
                const s = STATUS[n.status] || STATUS.PENDENTE;
                return (
                  <tr key={n.id} style={{ borderTop: '1px solid #e2e8f0' }}>
                    <td style={estilo.td}>{fmtData(n.created_at)}</td>
                    <td style={estilo.td}><Link href={`/admin/pedidos/${encodeURIComponent(n.order_id)}`} style={{ color: '#7c3aed' }}>{n.order_id.slice(0, 10)}…</Link></td>
                    <td style={estilo.td}>{fmtValor(n.valor)}</td>
                    <td style={estilo.td}><span style={{ padding: '2px 8px', borderRadius: 999, background: s.fundo, color: s.cor, fontWeight: 700 }}>{s.texto}</span></td>
                    <td style={estilo.td}>{n.numero_nfse || '—'}{n.emitida_em ? <div style={estilo.miudo}>{fmtData(n.emitida_em)}</div> : null}</td>
                    <td style={estilo.td}>{n.tomador_cpf ? `CPF ***${n.tomador_cpf.slice(3, 9)}**` : 'Não identificado'}</td>
                    <td style={{ ...estilo.td, maxWidth: 280, color: n.status === 'ERRO' ? '#b91c1c' : '#64748b' }}>
                      {n.chave_acesso ? <code style={{ fontSize: '0.7rem', wordBreak: 'break-all' }}>{n.chave_acesso}</code> : n.erro || (n.proxima_tentativa_em ? `Nova tentativa ${fmtData(n.proxima_tentativa_em)}` : '')}
                    </td>
                    <td style={{ ...estilo.td, whiteSpace: 'nowrap' }}>
                      {n.status === 'ERRO' && <button type="button" style={estilo.mini} onClick={() => acaoNota('tentar_novamente', n.id)}>Tentar de novo</button>}
                      {['ERRO', 'PENDENTE'].includes(n.status) && <button type="button" style={estilo.mini} onClick={() => acaoNota('ignorar', n.id)}>Sem nota</button>}
                      {n.status === 'EMITIDA' && <button type="button" style={estilo.mini} onClick={() => baixarXml(n.id)}>XML</button>}
                    </td>
                  </tr>
                );
              })}
              {!carregando && !(dados?.notas || []).length && (
                <tr><td colSpan={8} style={{ ...estilo.td, textAlign: 'center', color: '#64748b' }}>Nenhuma nota ainda.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p style={{ ...estilo.miudo, marginTop: 12 }}>
          Para ver o PDF (DANFSe) ou cancelar uma nota, use o <a href="https://www.nfse.gov.br/EmissorNacional" target="_blank" rel="noopener noreferrer">Emissor Nacional</a> com o certificado.
        </p>
      </section>
    </main>
  );
}

const estilo = {
  card: { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: '18px 18px', marginBottom: 16, boxShadow: '0 1px 3px rgba(15,23,42,0.05)' },
  h2: { fontSize: '1.05rem', margin: '0 0 8px', fontFamily: 'var(--font-family-title)' },
  miudo: { fontSize: '0.8rem', color: '#64748b', margin: '4px 0 0' },
  campo: { display: 'flex', flexDirection: 'column', gap: 4 },
  input: { padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.9rem', fontFamily: 'inherit' },
  botao: { padding: '9px 16px', borderRadius: 10, border: 'none', background: '#7c3aed', color: '#fff', fontWeight: 700, cursor: 'pointer' },
  botaoSec: { padding: '8px 14px', borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700, cursor: 'pointer' },
  mini: { padding: '4px 8px', marginRight: 6, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', fontSize: '0.75rem', cursor: 'pointer' },
  th: { padding: '6px 8px', fontWeight: 700 },
  td: { padding: '8px', verticalAlign: 'top' },
};
