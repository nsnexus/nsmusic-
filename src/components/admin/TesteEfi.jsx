'use client';

import { useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';

// "Testar Efí": em cada conta configurada, cria uma cobrança de teste e mostra em que etapa a Efí
// recusou e por quê, e se o aviso automático (webhook) está cadastrado (rota /api/admin/efi-teste).
// Serve para descobrir na hora por que o Pix parou de gerar.
export default function TesteEfi() {
  const [estado, setEstado] = useState('parado'); // parado | testando | pronto
  const [resultado, setResultado] = useState(null);
  const [erro, setErro] = useState('');

  const testar = async () => {
    setEstado('testando');
    setErro('');
    setResultado(null);
    try {
      const token = await getAdminAuthToken();
      const res = await fetch('/api/admin/efi-teste', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) throw new Error(json?.error || `Falha no teste (HTTP ${res.status})`);
      setResultado(json);
    } catch (err) {
      setErro(err.message);
    } finally {
      setEstado('pronto');
    }
  };

  return (
    <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 14, padding: 16, marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong style={{ fontSize: '1rem' }}>Pix da Efí</strong>
          <div style={{ fontSize: '0.82rem', color: '#6b7280' }}>Testa se o Pix está gerando e mostra o motivo quando não está.</div>
        </div>
        <button type="button" onClick={testar} disabled={estado === 'testando'}
          style={{ padding: '10px 16px', borderRadius: 10, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: estado === 'testando' ? 0.6 : 1 }}>
          {estado === 'testando' ? 'Testando…' : 'Testar Efí'}
        </button>
      </div>
      {erro && <p role="alert" style={{ color: '#b91c1c', margin: '12px 0 0' }}>{erro}</p>}
      {resultado && (
        <div style={{ marginTop: 12, fontSize: '0.88rem', display: 'grid', gap: 10 }}>
          {(resultado.contas?.length ? resultado.contas : [{ ...resultado, rotulo: 'Conta 1', ativa: true }]).map((c) => (
            <ContaEfi key={c.rotulo} conta={c} varias={(resultado.contas?.length || 1) > 1} />
          ))}
        </div>
      )}
    </section>
  );
}

function textoWebhook(w) {
  if (!w) return null;
  if (w.erro) return { ok: false, texto: `Aviso automático: ${w.erro.toLowerCase()}.` };
  if (!w.registrado) return { ok: false, texto: 'Aviso automático não cadastrado nesta conta: o pagamento é confirmado, mas leva alguns minutos a mais.' };
  if (!w.apontaParaODominioAtual) return { ok: false, texto: `Aviso automático aponta para "${w.host || 'endereço desconhecido'}", não para o site atual.` };
  if (!w.segredoConfere) return { ok: false, texto: 'Aviso automático cadastrado, mas com um segredo diferente do configurado na Cloudflare: o site recusa esses avisos.' };
  return { ok: true, texto: 'Aviso automático de pagamento cadastrado e conferido.' };
}

function ContaEfi({ conta, varias }) {
  const aviso = textoWebhook(conta.webhook);
  return (
    <div style={{ border: `1.5px solid ${conta.ativa && varias ? '#059669' : '#e5e7eb'}`, borderRadius: 10, padding: '10px 12px' }}>
      <p style={{ margin: '0 0 6px', fontWeight: 800, color: conta.ok ? '#15803d' : '#b91c1c' }}>
        {varias ? `${conta.rotulo}${conta.ativa ? ' · ⭐ ativa (gera os Pix novos)' : ''} — ` : ''}
        {conta.ok ? '✅ Pix gerando normalmente.' : '❌ A Efí recusou.'}
      </p>
      <p style={{ margin: '0 0 6px', color: '#6b7280' }}>Ambiente: {conta.ambiente} · chave {conta.chave}</p>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {(conta.etapas || []).map((e) => (
          <li key={e.etapa} style={{ marginBottom: 4 }}>
            {e.ok ? '✅' : '❌'} {e.etapa} ({(e.ms / 1000).toFixed(1)} s)
            {!e.ok && <> — {e.http ? `HTTP ${e.http} · ` : ''}{e.motivo}</>}
          </li>
        ))}
      </ul>
      {aviso && <p style={{ margin: '6px 0 0', color: aviso.ok ? '#15803d' : '#b45309' }}>{aviso.ok ? '✅' : '⚠️'} {aviso.texto}</p>}
    </div>
  );
}
