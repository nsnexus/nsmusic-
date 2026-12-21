'use client';

import { useEffect, useRef, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Raio-x e faxina do R2 (rota /api/admin/limpeza-r2, regras em src/lib/limpezaR2.js). Lê o
// armazenamento de 1.000 em 1.000 arquivos. Falhou uma página? Tenta de novo sozinho. Fechou a tela?
// Continua de onde parou.

const CHAVE = 'ns_faxina_r2';
const VALIDADE_MS = 12 * 60 * 60 * 1000;
const TENTATIVAS = 6;
const LINHAS = [
  ['orfao', 'Pedidos que não existem mais', true],
  ['naoPago', 'Não pagos há mais de 10 dias', true],
  ['naoPagoRecente', 'Não pagos com menos de 10 dias', false],
  ['pagoAudio', 'Pagos: músicas', false],
  ['pagoVideo', 'Pagos: vídeos dos últimos 30 dias', false],
  ['pagoVideoAntigo', 'Pagos: vídeos com mais de 30 dias', false],
  ['outros', 'Outros (fotos, voz, remix, excluídos no painel)', false],
];
const tamanho = (b) => (b >= 1024 ** 3
  ? `${(b / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`
  : `${Math.round(b / 1024 ** 2).toLocaleString('pt-BR')} MB`);
const num = (n) => n.toLocaleString('pt-BR');
const vazio = () => ({ lidos: 0, categorias: Object.fromEntries(LINHAS.map(([k]) => [k, { arquivos: 0, bytes: 0 }])), apagados: { arquivos: 0, bytes: 0 } });
const espera = (ms) => new Promise((r) => { setTimeout(r, ms); });

function ler() {
  try {
    const g = JSON.parse(localStorage.getItem(CHAVE) || 'null');
    return g && Date.now() - g.em < VALIDADE_MS ? g : null;
  } catch { return null; }
}
function guardar(g) {
  try {
    if (g) localStorage.setItem(CHAVE, JSON.stringify({ ...g, em: Date.now() }));
    else localStorage.removeItem(CHAVE);
  } catch { /* sem armazenamento: só não continua depois */ }
}

async function pedirPagina(apagar, cursor, renovar) {
  const token = await getAdminAuthToken(renovar);
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' };
  const res = await fetch(apagar ? '/api/admin/limpeza-r2' : `/api/admin/limpeza-r2${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, {
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(90000),
    ...(apagar ? { method: 'POST', body: JSON.stringify({ confirmar: true, cursor }) } : {}),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) {
    const e = new Error(`${json?.error || 'Falha ao ler o armazenamento.'} (${json?.codigo || `HTTP ${res.status}`})`);
    e.status = res.status;
    throw e;
  }
  return json;
}

export default function LimpezaArmazenamento() {
  const [estado, setEstado] = useState('parado'); // parado | analisando | analisado | apagando | apagado
  const [totais, setTotais] = useState(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [pendente, setPendente] = useState(null);
  const parar = useRef(false);
  const vivo = useRef(true);

  useEffect(() => {
    vivo.current = true;
    const g = ler();
    if (g) {
      setTotais(g.totais);
      if (g.cursor) setPendente(g);
      else setEstado(g.apagar ? 'apagado' : 'analisado');
    }
    return () => { vivo.current = false; };
  }, []);

  const percorrer = async (apagar, retomar = null) => {
    setErro('');
    setPendente(null);
    parar.current = false;
    setEstado(apagar ? 'apagando' : 'analisando');
    let cursor = retomar?.cursor || '';
    let soma = retomar?.totais || vazio();
    setTotais(soma);
    try {
      do {
        let r = null;
        for (let t = 1; !r; t += 1) {
          try {
            r = await pedirPagina(apagar, cursor, t === 2);
          } catch (e) {
            if (t >= TENTATIVAS || e.status === 403 || !vivo.current || parar.current) throw e;
            setAviso(`O servidor demorou. Tentando de novo (${t} de ${TENTATIVAS - 1})…`);
            await espera(Math.min(2000 * t, 10000));
          }
        }
        setAviso('');
        const categorias = {};
        for (const [k] of LINHAS) {
          const a = soma.categorias[k];
          const b = r.categorias?.[k] || { arquivos: 0, bytes: 0 };
          categorias[k] = { arquivos: a.arquivos + b.arquivos, bytes: a.bytes + b.bytes };
        }
        soma = {
          lidos: soma.lidos + r.lidos,
          categorias,
          apagados: { arquivos: soma.apagados.arquivos + r.apagados.arquivos, bytes: soma.apagados.bytes + r.apagados.bytes },
        };
        cursor = r.proximoCursor || '';
        guardar({ apagar, cursor, totais: soma });
        if (!vivo.current) return;
        setTotais(soma);
      } while (cursor && !parar.current);
      if (cursor) {
        setPendente({ apagar, cursor, totais: soma });
        setEstado('parado');
      } else {
        setEstado(apagar ? 'apagado' : 'analisado');
      }
    } catch (e) {
      if (!vivo.current) return;
      setAviso('');
      setErro(`${e?.name === 'TimeoutError' ? 'O servidor não respondeu.' : e.message} Toque em Continuar para seguir de onde parou.`);
      setPendente({ apagar, cursor, totais: soma });
      setEstado('parado');
    }
  };

  const ocupado = estado === 'analisando' || estado === 'apagando';
  const c = totais?.categorias;
  const total = c ? LINHAS.reduce((a, [k]) => a + c[k].bytes, 0) : 0;
  const sai = c ? c.orfao.bytes + c.naoPago.bytes : 0;
  const saiArquivos = c ? c.orfao.arquivos + c.naoPago.arquivos : 0;

  return (
    <section style={s.card}>
      <h2 style={s.titulo}>Armazenamento (R2)</h2>
      <p style={s.texto}>
        Analise para ver o que ocupa espaço. A análise não apaga nada. Deixe esta tela aberta; se fechar, dá para continuar depois.
      </p>

      <div style={s.linha}>
        {pendente && !ocupado ? (
          <button type="button" onClick={() => percorrer(pendente.apagar, pendente)} style={{ ...s.botao, ...s.principal }}>
            Continuar {pendente.apagar ? 'a faxina' : 'a análise'}
          </button>
        ) : null}
        <button type="button" onClick={() => percorrer(false)} disabled={ocupado} style={s.botao}>
          {estado === 'analisando' ? 'Analisando…' : totais ? 'Analisar do começo' : 'Analisar armazenamento'}
        </button>
        {estado === 'analisado' && sai > 0 ? (
          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Apagar ${num(saiArquivos)} arquivos (${tamanho(sai)}) de pedidos não pagos há mais de 10 dias ou que não existem mais? Os pedidos não pagos também saem do banco. Não dá para desfazer.`)) percorrer(true);
            }}
            style={{ ...s.botao, ...s.perigo }}
          >
            Apagar {tamanho(sai)}
          </button>
        ) : null}
        {ocupado ? <button type="button" onClick={() => { parar.current = true; }} style={s.botao}>Parar</button> : null}
      </div>

      {erro ? <p role="alert" style={s.erro}>{erro}</p> : null}
      {aviso ? <p role="status" style={s.texto}>{aviso}</p> : null}

      {totais ? (
        <div role="status" style={{ marginTop: 14 }}>
          <p style={s.resultado}>
            {ocupado ? 'Lidos até agora: ' : 'Total lido: '}<strong>{num(totais.lidos)}</strong> arquivos, <strong>{tamanho(total)}</strong>
            {totais.apagados.arquivos ? <> · apagados <strong>{num(totais.apagados.arquivos)}</strong> arquivos, <strong>{tamanho(totais.apagados.bytes)}</strong></> : null}
          </p>
          <table style={s.tabela}>
            <thead>
              <tr><th scope="col" style={s.th}>O que é</th><th scope="col" style={{ ...s.th, ...s.dir }}>Arquivos</th><th scope="col" style={{ ...s.th, ...s.dir }}>Espaço</th></tr>
            </thead>
            <tbody>
              {LINHAS.map(([k, rotulo, apagavel]) => (
                <tr key={k}>
                  <th scope="row" style={{ ...s.td, textAlign: 'left', fontWeight: apagavel ? 700 : 500, color: apagavel ? '#b91c1c' : '#334155' }}>{rotulo}{apagavel ? ' (sai na faxina)' : ''}</th>
                  <td style={{ ...s.td, ...s.dir }}>{num(c[k].arquivos)}</td>
                  <td style={{ ...s.td, ...s.dir, fontWeight: 700 }}>{tamanho(c[k].bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

const s = {
  card: { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 'clamp(16px, 4vw, 24px)', marginTop: 24 },
  titulo: { margin: '0 0 6px', fontSize: '1.1rem', fontWeight: 800, color: '#0f172a' },
  texto: { margin: '0 0 14px', fontSize: '0.88rem', color: '#64748b', lineHeight: 1.5 },
  linha: { display: 'flex', gap: 10, flexWrap: 'wrap' },
  botao: { border: '1px solid #cbd5e1', background: '#fff', borderRadius: 10, padding: '10px 14px', fontSize: '0.9rem', fontWeight: 700, color: '#334155', cursor: 'pointer' },
  principal: { background: '#0f172a', borderColor: '#0f172a', color: '#fff' },
  perigo: { background: '#dc2626', borderColor: '#dc2626', color: '#fff' },
  erro: { margin: '12px 0 0', color: '#b91c1c', fontSize: '0.88rem' },
  resultado: { margin: '0 0 8px', fontSize: '0.92rem', color: '#0f172a' },
  tabela: { width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem', fontVariantNumeric: 'tabular-nums' },
  th: { textAlign: 'left', padding: '6px 4px', color: '#64748b', fontWeight: 600, borderBottom: '1px solid #e2e8f0' },
  td: { padding: '8px 4px', borderBottom: '1px solid #f1f5f9', color: '#334155' },
  dir: { textAlign: 'right', whiteSpace: 'nowrap' },
};
