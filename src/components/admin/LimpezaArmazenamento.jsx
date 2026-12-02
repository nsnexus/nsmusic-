'use client';

import { useRef, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// Faxina das músicas órfãs no R2 (pedido apagado, música ficou). Primeiro simula e mostra quanto
// sairia; só apaga depois de confirmar. Vai página por página até o fim (rota /api/admin/limpeza-r2).

const gb = (bytes) => `${(bytes / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;
const vazio = { pastas: 0, orfas: 0, arquivos: 0, bytes: 0 };

async function chamar({ apagar, cursor }) {
  const token = await getAdminAuthToken();
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' };
  const res = apagar
    ? await fetch('/api/admin/limpeza-r2', { method: 'POST', headers, body: JSON.stringify({ confirmar: true, cursor }) })
    : await fetch(`/api/admin/limpeza-r2${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { headers, cache: 'no-store' });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error((json?.error || 'Falha ao varrer o armazenamento.') + (json?.codigo ? ` (${json.codigo})` : ` (HTTP ${res.status})`));
  return json;
}

export default function LimpezaArmazenamento() {
  const [estado, setEstado] = useState('parado'); // parado | simulando | simulado | apagando | apagado
  const [totais, setTotais] = useState(vazio);
  const [erro, setErro] = useState('');
  const parar = useRef(false);

  const percorrer = async (apagar) => {
    setErro('');
    setTotais(vazio);
    parar.current = false;
    setEstado(apagar ? 'apagando' : 'simulando');
    let cursor = '';
    let soma = { ...vazio };
    try {
      do {
        const r = await chamar({ apagar, cursor });
        soma = { pastas: soma.pastas + r.pastas, orfas: soma.orfas + r.orfas, arquivos: soma.arquivos + r.arquivos, bytes: soma.bytes + r.bytes };
        setTotais(soma);
        cursor = r.proximoCursor || '';
      } while (cursor && !parar.current);
      setEstado(apagar ? 'apagado' : 'simulado');
    } catch (e) {
      setErro(`${e.message} O que já foi contado aparece abaixo; dá para rodar de novo.`);
      setEstado('parado');
    }
  };

  const ocupado = estado === 'simulando' || estado === 'apagando';

  return (
    <section style={s.card}>
      <h2 style={s.titulo}>Armazenamento: músicas órfãs</h2>
      <p style={s.texto}>
        Músicas guardadas no R2 de pedidos que já foram apagados (não pagos). Músicas de pedidos pagos ou
        ainda no prazo de 10 dias não entram. Simule primeiro: nada é apagado na simulação.
      </p>

      <div style={s.linha}>
        <button type="button" onClick={() => percorrer(false)} disabled={ocupado} style={s.botao}>
          {estado === 'simulando' ? 'Simulando…' : 'Simular faxina'}
        </button>
        {estado === 'simulado' && totais.orfas > 0 ? (
          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Apagar ${totais.arquivos} arquivos (${gb(totais.bytes)}) de ${totais.orfas} pedidos que não existem mais? Não dá para desfazer.`)) percorrer(true);
            }}
            style={{ ...s.botao, ...s.perigo }}
          >
            Apagar {gb(totais.bytes)} de músicas órfãs
          </button>
        ) : null}
        {ocupado ? <button type="button" onClick={() => { parar.current = true; }} style={s.botao}>Parar</button> : null}
      </div>

      {erro ? <p role="alert" style={s.erro}>{erro}</p> : null}

      {estado !== 'parado' || totais.pastas > 0 ? (
        <p role="status" style={s.resultado}>
          {estado === 'apagado' ? 'Apagado: ' : estado === 'apagando' ? 'Apagando… ' : 'Encontrado: '}
          <strong>{totais.orfas}</strong> pedidos órfãos, <strong>{totais.arquivos}</strong> arquivos,{' '}
          <strong>{gb(totais.bytes)}</strong> (de {totais.pastas} pedidos verificados).
        </p>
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
  perigo: { background: '#dc2626', borderColor: '#dc2626', color: '#fff' },
  erro: { margin: '12px 0 0', color: '#b91c1c', fontSize: '0.88rem' },
  resultado: { margin: '12px 0 0', fontSize: '0.92rem', color: '#0f172a' },
};
