'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Vendas do dia e acumulado do mês (src/lib/painelVendas.js, rota /api/admin/vendas).
// A rota devolve o último resultado guardado na hora e recalcula em segundo plano; quando ela avisa
// que está atualizando, a tela busca de novo em 15 s para pegar os números novos.

const ATUALIZAR_MS = 60 * 1000;
const REBUSCAR_MS = 15 * 1000;
const ESPERAS_ERRO_MS = [3000, 6000, 12000, 20000]; // falhou: tenta de novo sozinho
const brl = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ajustesTexto = (a) => `${a.qtd} · ${brl(a.valor)}`;
const dataCurta = (dia) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

async function buscar(renovar = false, forcar = false) {
  const token = await getAdminAuthToken(renovar);
  return fetch(`/api/admin/vendas${forcar ? '?forcar=1' : ''}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
    signal: AbortSignal.timeout(40000),
  });
}

function Numero({ rotulo, valor, destaque, cor }) {
  return (
    <div style={{ ...s.numero, ...(destaque ? s.numeroDestaque : null) }}>
      <span style={s.rotulo}>{rotulo}</span>
      <strong style={{ ...s.valor, ...(destaque ? s.valorDestaque : null), ...(cor ? { color: cor } : null) }}>{valor}</strong>
    </div>
  );
}

export default function VendasPainel() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);

  const rebuscar = useRef(null);
  const falhas = useRef(0);
  const carregar = useCallback(async (forcar = false, ehRebusca = false) => {
    setCarregando(true);
    clearTimeout(rebuscar.current);
    try {
      let res = await buscar(false, forcar);
      if (res.status === 401) res = await buscar(true, forcar);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error((json?.error || 'Não foi possível carregar as vendas.') + (json?.codigo ? ` (${json.codigo})` : ''));
      falhas.current = 0;
      setDados(json);
      setErro(json.desatualizado ? 'O banco está lento; mostrando a última conta guardada.' : '');
      // Uma rebusca só: cada busca com o guardado velho dispara outra conta no servidor.
      if (json.atualizando && !ehRebusca) rebuscar.current = setTimeout(() => carregar(false, true), REBUSCAR_MS);
    } catch (e) {
      const proxima = ESPERAS_ERRO_MS[falhas.current];
      falhas.current += 1;
      const motivo = e?.name === 'TimeoutError' ? 'As vendas demoraram para responder.' : e.message;
      setErro(proxima ? `${motivo} Tentando de novo…` : motivo);
      if (proxima) rebuscar.current = setTimeout(() => carregar(false, true), proxima);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
    const id = setInterval(() => carregar(), ATUALIZAR_MS);
    return () => { clearInterval(id); clearTimeout(rebuscar.current); };
  }, [carregar]);

  if (!dados) {
    return (
      <section style={s.card} aria-busy={carregando}>
        {erro ? (
          <div role="alert" style={s.erro}>
            {erro}
            <button type="button" onClick={() => carregar(true)} style={s.botao}>Tentar de novo</button>
          </div>
        ) : <p style={s.carregando}>Carregando vendas…</p>}
      </section>
    );
  }

  const { hoje, ontem, mes, anuncios } = dados;
  const lucroCor = (v) => ((Number(v) || 0) >= 0 ? '#047857' : '#b91c1c');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section style={s.card}>
        <div style={s.topo}>
          <h2 style={s.titulo}>Hoje</h2>
          <button type="button" onClick={() => carregar(true)} disabled={carregando} style={s.botao}>
            {carregando || dados.atualizando ? `Atualizando… (${hora(dados.atualizadoEm)})` : `Atualizado às ${hora(dados.atualizadoEm)} · Atualizar`}
          </button>
        </div>
        {erro ? <p role="alert" style={s.erroPequeno}>{erro}{dados.desatualizado ? '' : ' Mostrando os últimos números carregados.'}</p> : null}
        <div style={s.grade}>
          <Numero rotulo="Faturamento" valor={brl(hoje.faturamento)} destaque />
          <Numero rotulo="Vendas" valor={hoje.vendas} destaque />
          <Numero rotulo="Ticket médio" valor={brl(hoje.ticketMedio)} />
          {hoje.ajustes ? <Numero rotulo="Ajustes pagos" valor={ajustesTexto(hoje.ajustes)} /> : null}
          {anuncios ? <Numero rotulo="Anúncios" valor={brl(anuncios.hoje)} /> : null}
          {anuncios ? <Numero rotulo="Lucro (vendas − anúncios)" valor={brl(anuncios.lucroHoje)} cor={lucroCor(anuncios.lucroHoje)} /> : null}
        </div>
        <p style={s.nota}>
          Ontem: {brl(ontem.faturamento)} em {ontem.vendas} vendas.
          {!anuncios ? ' Gasto com anúncios indisponível agora.' : (anuncios.desatualizado && anuncios.atualizadoEm ? ` Anúncios da última leitura (${hora(anuncios.atualizadoEm)}).` : '')}
        </p>
      </section>

      <section style={s.card}>
        <h2 style={s.titulo}>Mês até agora</h2>
        <div style={s.grade}>
          <Numero rotulo="Faturamento" valor={brl(mes.faturamento)} destaque />
          <Numero rotulo="Vendas" valor={mes.vendas} destaque />
          <Numero rotulo="Ticket médio" valor={brl(mes.ticketMedio)} />
          {mes.ajustes ? <Numero rotulo="Ajustes pagos" valor={ajustesTexto(mes.ajustes)} /> : null}
          <Numero rotulo="Média por dia" valor={mes.dias.length > 1 ? brl(mes.mediaPorDia) : '—'} />
          {anuncios ? <Numero rotulo="Anúncios" valor={brl(anuncios.mes)} /> : null}
          {anuncios ? <Numero rotulo="Lucro (vendas − anúncios)" valor={brl(anuncios.lucroMes)} cor={lucroCor(anuncios.lucroMes)} /> : null}
        </div>

        <div style={{ overflowX: 'auto', marginTop: 16 }}>
          <table style={s.tabela}>
            <thead>
              <tr>
                <th style={s.th}>Dia</th>
                <th style={s.thNum}>Vendas</th>
                {mes.ajustes ? <th style={s.thNum}>Ajustes</th> : null}
                <th style={s.thNum}>Faturamento</th>
                {anuncios ? <th style={s.thNum}>Anúncios</th> : null}
                {anuncios ? <th style={s.thNum}>Lucro</th> : null}
              </tr>
            </thead>
            <tbody>
              {mes.dias.map((d) => (
                <tr key={d.dia}>
                  <td style={s.td}>
                    {dataCurta(d.dia)}{d.dia === hoje.dia ? ' (hoje)' : ''}
                    {d.pendente ? <span style={{ marginLeft: 6, fontSize: '0.75rem', color: '#b45309' }}>recontando…</span> : null}
                  </td>
                  <td style={s.tdNum}>{d.vendas}</td>
                  {mes.ajustes ? <td style={s.tdNum}>{d.ajustes?.qtd ? ajustesTexto(d.ajustes) : '—'}</td> : null}
                  <td style={s.tdNum}>{brl(d.faturamento)}</td>
                  {anuncios ? <td style={s.tdNum}>{brl(d.anuncios)}</td> : null}
                  {anuncios ? <td style={{ ...s.tdNum, color: lucroCor(d.faturamento - (d.anuncios || 0)) }}>{brl(d.faturamento - (d.anuncios || 0))}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const s = {
  card: { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 'clamp(16px, 4vw, 24px)' },
  topo: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  titulo: { margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#0f172a' },
  grade: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(168px, 1fr))', gap: 10, marginTop: 14 },
  numero: { border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, overflow: 'hidden' },
  numeroDestaque: { background: '#f8fafc' },
  rotulo: { fontSize: '0.8rem', fontWeight: 700, color: '#64748b' },
  valor: { fontSize: 'clamp(0.98rem, 1.2vw, 1.15rem)', fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  valorDestaque: { fontSize: 'clamp(1.1rem, 1.45vw, 1.38rem)' },
  nota: { margin: '12px 0 0', fontSize: '0.85rem', color: '#64748b' },
  botao: { border: '1px solid #cbd5e1', background: '#fff', borderRadius: 10, padding: '8px 12px', fontSize: '0.82rem', fontWeight: 700, color: '#334155', cursor: 'pointer' },
  carregando: { margin: 0, color: '#64748b' },
  erro: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', color: '#b91c1c', fontWeight: 600 },
  erroPequeno: { margin: '10px 0 0', color: '#b91c1c', fontSize: '0.85rem' },
  tabela: { width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' },
  th: { textAlign: 'left', padding: '8px 10px', borderBottom: '2px solid #e2e8f0', color: '#64748b', fontWeight: 700 },
  thNum: { textAlign: 'right', padding: '8px 10px', borderBottom: '2px solid #e2e8f0', color: '#64748b', fontWeight: 700 },
  td: { padding: '8px 10px', borderBottom: '1px solid #f1f5f9', color: '#0f172a', whiteSpace: 'nowrap' },
  tdNum: { padding: '8px 10px', borderBottom: '1px solid #f1f5f9', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#0f172a', whiteSpace: 'nowrap' },
};
