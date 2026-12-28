'use client';

import { useRef, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';
import { diaSp } from '@/lib/relogioSp';
import { etapasDoFunil, somarFunis } from '@/lib/funilDia';

// "Onde estamos perdendo venda" (pedido do dono, 27/12/2026). Só conta quando ele toca no período.
// Pedido não pago é apagado depois de 10 dias, por isso o máximo aqui é 7.

const DIA_MS = 24 * 3600 * 1000;
const diasAtras = (i) => diaSp(new Date(Date.now() - i * DIA_MS));
const PERIODOS = [['Hoje', () => [diasAtras(0)]], ['Ontem', () => [diasAtras(1)]], ['Últimos 7 dias', () => [1, 2, 3, 4, 5, 6, 7].map(diasAtras)]];
const num = (v) => (Number(v) || 0).toLocaleString('pt-BR');

async function pedir(dia) {
  const chamar = async (renovar) => {
    const token = await getAdminAuthToken(renovar);
    return fetch(`/api/admin/funil?dia=${dia}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store', signal: AbortSignal.timeout(40000) });
  };
  let res = await chamar(false);
  if (res.status === 401) res = await chamar(true);
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error(json?.error || 'Não foi possível contar agora.');
  return json;
}

export default function FunilVendas() {
  const [periodo, setPeriodo] = useState('');
  const [funil, setFunil] = useState(null);
  const [andamento, setAndamento] = useState('');
  const [erro, setErro] = useState('');
  const vez = useRef(0);

  const abrir = async (nome, listar) => {
    const minha = ++vez.current;
    setPeriodo(nome); setFunil(null); setErro('');
    const dias = listar();
    const prontos = [];
    try {
      for (const dia of dias) {
        setAndamento(dias.length > 1 ? `Contando dia ${prontos.length + 1} de ${dias.length}…` : 'Contando…');
        const f = await pedir(dia);
        if (vez.current !== minha) return;
        prontos.push(f);
        setFunil(somarFunis(prontos));
      }
    } catch (e) {
      if (vez.current === minha) setErro(e?.name === 'TimeoutError' ? 'O banco demorou para responder. Tente de novo.' : e.message);
    } finally {
      if (vez.current === minha) setAndamento('');
    }
  };

  const etapas = funil ? etapasDoFunil(funil) : [];
  const pior = etapas.slice(1).reduce((a, e) => (!a || e.perdeu > a.perdeu ? e : a), null);

  return (
    <section style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 'clamp(16px, 4vw, 24px)', marginTop: 16 }}>
      <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#0f172a' }}>Onde o cliente para</h2>
      <div role="group" aria-label="Período do funil" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        {PERIODOS.map(([nome, listar]) => (
          <button key={nome} type="button" aria-pressed={periodo === nome} disabled={Boolean(andamento)} onClick={() => abrir(nome, listar)}
            style={{ minHeight: 44, padding: '8px 14px', borderRadius: 10, border: '1px solid #cbd5e1', background: periodo === nome ? '#0f172a' : '#fff', color: periodo === nome ? '#fff' : '#334155', fontWeight: 700, cursor: 'pointer' }}>
            {nome}
          </button>
        ))}
      </div>
      {andamento && <p role="status" style={{ margin: '12px 0 0', color: '#1d4ed8', fontSize: '0.88rem' }}>{andamento}</p>}
      {erro && <p role="alert" style={{ margin: '12px 0 0', color: '#b91c1c', fontSize: '0.88rem' }}>{erro}</p>}
      {funil && (
        <>
          <p style={{ margin: '14px 0 0', color: '#334155' }}>
            <strong>{num(funil.musicas)} músicas</strong>: {num(funil.principais)} principais e {num(funil.bonus)} bônus (grátis).<br />
            Conversão: <strong style={{ fontSize: '1.2rem', color: '#047857' }}>{String(funil.conversao).replace('.', ',')}%</strong> das principais.
          </p>
          <ol style={{ listStyle: 'none', margin: '14px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {etapas.map((e, i) => (
              <li key={e.nome}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '0.92rem', color: '#0f172a' }}>
                  <span>{e.nome}</span><strong style={{ fontVariantNumeric: 'tabular-nums' }}>{num(e.qtd)}</strong>
                </div>
                <div aria-hidden="true" style={{ height: 10, borderRadius: 6, background: '#f1f5f9', marginTop: 4 }}>
                  <div style={{ height: '100%', borderRadius: 6, width: `${funil.principais ? (e.qtd / funil.principais) * 100 : 0}%`, background: '#7c3aed' }} />
                </div>
                {i > 0 && e.perdeu > 0 && (
                  <div style={{ fontSize: '0.8rem', marginTop: 3, color: e === pior ? '#b91c1c' : '#64748b', fontWeight: e === pior ? 700 : 400 }}>
                    {num(e.perdeu)} pararam antes daqui ({e.percPerda}%){e === pior ? ' · maior perda' : ''}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {periodo === 'Hoje' && <p style={{ margin: '12px 0 0', fontSize: '0.82rem', color: '#64748b' }}>Hoje ainda sobe: muita gente cria agora e paga mais tarde. Para julgar, olhe ontem ou os 7 dias.</p>}
        </>
      )}
    </section>
  );
}
