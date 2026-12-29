'use client';

import { useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';
import { SKU_PRICES, GERACOES_EXTRAS_POR_SKU } from '@/lib/pricing';
import { totalGeracoesExtras, pedidosQueUsaram, pedidoEhGeracaoExtra } from '@/lib/geracoesExtrasRegras';

const EXTRAS = GERACOES_EXTRAS_POR_SKU.combo_familia;
const PRECO = SKU_PRICES.combo_familia.toFixed(2).replace('.', ',');
const caixa = { marginTop: 14, padding: 14, borderRadius: 10, border: '1px solid #fcd34d', background: '#fffbeb' };

// Painel do pedido: libera o Pacote Família inteiro para quem pagou por fora do site.
export default function LiberarPacoteFamilia({ order, orderId, onLiberado }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState(PRECO);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  const total = totalGeracoesExtras(order);
  if (total > 0) {
    return (
      <p role="status" style={{ ...caixa, margin: '14px 0 0', borderColor: '#86efac', background: '#f0fdf4', color: '#166534', fontSize: '0.88rem', fontWeight: 700 }}>
        👨‍👩‍👧 Pacote Família liberado · {pedidosQueUsaram(order).length} de {total} músicas extras usadas
      </p>
    );
  }
  if (pedidoEhGeracaoExtra(order)) return null;

  const liberar = async () => {
    const texto = valor.trim();
    const valorTotal = Number(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto);
    if (!texto || !Number.isFinite(valorTotal) || valorTotal < 0) {
      setErro('Digite o valor, ex.: 39,90.');
      return;
    }
    setEnviando(true);
    setErro('');
    try {
      const token = await getAdminAuthToken();
      const res = await fetch('/api/admin/liberar-familia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ orderId, valorTotal }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Não consegui liberar. Tente de novo.');
      setAberto(false);
      await onLiberado?.();
    } catch (err) {
      setErro(err?.message || 'Não consegui liberar. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  };

  const botao = { minHeight: 44, padding: '10px 14px', borderRadius: 10, border: '1px solid #b45309', background: '#b45309', color: '#fff', fontSize: '0.9rem', fontWeight: 800, cursor: enviando ? 'default' : 'pointer' };

  if (!aberto) {
    return <button type="button" onClick={() => setAberto(true)} style={{ ...botao, width: '100%', marginTop: 14 }}>👨‍👩‍👧 Liberar Pacote Família</button>;
  }
  return (
    <div style={caixa}>
      <p style={{ margin: '0 0 10px', fontSize: '0.86rem', lineHeight: 1.45, color: '#78350f' }}>
        Libera a música, o vídeo, a carta, a retrospectiva e mais {EXTRAS} músicas extras no WhatsApp deste pedido.
      </p>
      <label htmlFor="familia-valor" style={{ display: 'block', marginBottom: 6, fontSize: '0.82rem', fontWeight: 700, color: '#334155' }}>Quanto o cliente pagou no total (R$)</label>
      <input id="familia-valor" type="text" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)}
        style={{ width: '100%', boxSizing: 'border-box', minHeight: 44, padding: '10px 12px', borderRadius: 10, border: '1px solid #cbd5e1', fontSize: '1rem' }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button type="button" onClick={liberar} disabled={enviando} style={{ ...botao, flex: 1 }}>{enviando ? 'Liberando…' : 'Confirmar'}</button>
        <button type="button" onClick={() => { setAberto(false); setErro(''); }} disabled={enviando} style={{ ...botao, background: '#fff', color: '#334155', borderColor: '#cbd5e1' }}>Cancelar</button>
      </div>
      {erro && <p role="alert" style={{ margin: '10px 0 0', fontSize: '0.85rem', color: '#b91c1c' }}>{erro}</p>}
    </div>
  );
}
