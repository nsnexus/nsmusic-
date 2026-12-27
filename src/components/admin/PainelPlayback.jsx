'use client';

import { useEffect, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';
import { faixasDoPedido } from '@/lib/faixasDoPedido';
import { buildAudioProxySrc } from '@/lib/audioProxy';

// Pedido no painel: ouvir o playback atual, gravar de outra versão ou deixar o cliente escolher de novo.
const INTERVALO_MS = 6000;
const MAX_CONSULTAS = 70; // ~7 min

const botao = { padding: '11px 14px', borderRadius: 8, fontWeight: 800, fontSize: '0.88rem' };

export default function PainelPlayback({ orderId, order }) {
  const [atual, setAtual] = useState({ status: order?.playbackStatus || null, url: order?.playbackUrl || '', erro: order?.playbackError || '', escolhida: order?.playbackChosenAudioUrl || '' });
  const [escolha, setEscolha] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState('');
  const [erro, setErro] = useState('');

  const faixas = faixasDoPedido(order);
  const gerando = atual.status === 'GERANDO';

  useEffect(() => {
    if (!gerando) return undefined;
    let vezes = 0;
    const timer = setInterval(async () => {
      vezes += 1;
      if (vezes > MAX_CONSULTAS) {
        clearInterval(timer);
        setErro('Demorou mais que o normal. Atualize a página e tente gerar de novo.');
        return;
      }
      try {
        const token = await getAdminAuthToken().catch(() => null);
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}?t=${Date.now()}`, { cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!res.ok) return;
        const json = await res.json();
        const o = json?.order || json;
        if (o?.playbackStatus && o.playbackStatus !== 'GERANDO') {
          setAtual({ status: o.playbackStatus, url: o.playbackUrl || '', erro: o.playbackError || '', escolhida: o.playbackChosenAudioUrl || '' });
          setMsg(o.playbackStatus === 'READY' ? '✅ Playback novo pronto. Ouça antes de avisar o cliente.' : '');
        }
      } catch (e) {
        console.warn('[PainelPlayback] Consulta falhou:', e?.message);
      }
    }, INTERVALO_MS);
    return () => clearInterval(timer);
  }, [gerando, orderId]);

  const enviar = async (acao) => {
    const texto = acao === 'gerar'
      ? 'Gerar o playback com a versão escolhida? O atual sai da página do cliente.'
      : 'Tirar o playback atual e deixar o cliente escolher a versão de novo? Ele não paga nada.';
    if (!window.confirm(texto)) return;
    setEnviando(true);
    setErro('');
    setMsg('');
    try {
      const token = await getAdminAuthToken().catch(() => null);
      const res = await fetch('/api/admin/playback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ orderId, acao, ...(acao === 'gerar' ? { audioUrl: escolha } : {}) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `Falha (HTTP ${res.status})`);
      setAtual({ status: json.playbackStatus || null, url: '', erro: '', escolhida: acao === 'gerar' ? escolha : '' });
      setMsg(acao === 'gerar' ? 'Gerando… leva de 2 a 5 minutos.' : '✅ Liberado. O cliente atualiza a página, escolhe a versão e gera.');
    } catch (err) {
      setErro(err?.message || 'Não consegui refazer.');
    } finally {
      setEnviando(false);
    }
  };

  const travado = enviando || gerando;
  const nomeDaEscolhida = faixas.find((f) => f.url === atual.escolhida);

  return (
    <section aria-label="Playback do cliente" style={{ margin: '16px 0', padding: 16, borderRadius: 12, border: '1px solid #e2e8f0', background: '#ffffff' }}>
      <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>🎧 Playback</h2>
      <p style={{ margin: '4px 0 10px', fontSize: '0.88rem', color: '#475569' }}>
        {gerando ? 'Gerando agora.' : atual.url ? 'Pronto na página do cliente.' : atual.status === 'FAILED' ? `Falhou: ${atual.erro || 'sem motivo gravado'}.` : 'O cliente ainda não gerou.'}
        {nomeDaEscolhida && <> Feito com a <strong>Versão {nomeDaEscolhida.versao}, faixa {nomeDaEscolhida.faixa}</strong>.</>}
      </p>
      {atual.url && !gerando && <audio key={atual.url} controls preload="none" src={buildAudioProxySrc(atual.url)} style={{ width: '100%', marginBottom: 12 }} />}

      {faixas.length > 0 && (
        <fieldset disabled={travado} style={{ border: 'none', margin: 0, padding: 0 }}>
          <legend style={{ fontSize: '0.88rem', fontWeight: 700, color: '#0f172a', marginBottom: 8 }}>Qual versão é a certa?</legend>
          {faixas.map((f) => (
            <div key={f.url} style={{ padding: 10, marginBottom: 8, borderRadius: 8, border: `1.5px solid ${escolha === f.url ? '#7c3aed' : '#e2e8f0'}` }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '0.88rem', color: '#0f172a', minHeight: 32 }}>
                <input type="radio" name="faixa-playback" checked={escolha === f.url} onChange={() => setEscolha(f.url)} />
                Versão {f.versao}, faixa {f.faixa}{f.ativa ? ' ⭐ ativa no pedido' : ''}
              </label>
              <audio controls preload="none" src={buildAudioProxySrc(f.url)} style={{ width: '100%', marginTop: 6 }} />
            </div>
          ))}
        </fieldset>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" onClick={() => enviar('gerar')} disabled={travado || !escolha} style={{ ...botao, border: 'none', color: '#ffffff', background: travado || !escolha ? '#cbd5e1' : '#7c3aed' }}>
          {gerando ? 'Gerando…' : '🔁 Gerar com esta versão'}
        </button>
        {(atual.url || atual.status === 'FAILED') && (
          <button type="button" onClick={() => enviar('liberar')} disabled={travado} style={{ ...botao, border: '1px solid #cbd5e1', color: '#334155', background: '#ffffff' }}>
            Deixar o cliente escolher de novo
          </button>
        )}
      </div>
      {msg && <p role="status" style={{ margin: '10px 0 0', fontSize: '0.88rem', fontWeight: 700, color: '#166534' }}>{msg}</p>}
      {erro && <p role="alert" style={{ margin: '10px 0 0', fontSize: '0.88rem', color: '#b91c1c' }}>❌ {erro}</p>}
    </section>
  );
}
