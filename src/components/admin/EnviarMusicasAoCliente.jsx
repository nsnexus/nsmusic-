'use client';

import { useState } from 'react';
import { compartilharFaixas, faixasJaBaixadas, urlDaFaixa, mensagemComMusicas } from '@/lib/atendimentoCliente';
import { faixasDoPedido, whatsappDoCliente } from '@/lib/atendimentoApp';
import { copiarTexto } from '@/lib/copiarTexto';
import { DOMINIO_CANONICO } from '@/lib/siteUrl';

// Pedido do painel → mandar as músicas para o cliente (pedido do dono 20/12/2026, igual ao app de
// atendimento):
//   1. "Compartilhar as 2 músicas": baixa os MP3 e abre o compartilhar do Android com os arquivos;
//      o número do cliente vai copiado para colar na busca do WhatsApp.
//   2. "Mandar direto pro cliente": abre a conversa DELE no WhatsApp com agradecimento + links das
//      músicas já escritos. Site não consegue anexar arquivo numa conversa escolhida — por isso links.
// `compacto`: só o botão de compartilhar, para o topo do pedido.
export default function EnviarMusicasAoCliente({ order, compacto = false }) {
  const [estado, setEstado] = useState('');
  const [aviso, setAviso] = useState('');
  if (!order?.id) return null;

  const faixas = faixasDoPedido(order);
  if (faixas.length === 0) return null;
  const wa = whatsappDoCliente(order.customerPhone);
  const pago = order.paymentStatus === 'PAGAMENTO_APROVADO' || order.paymentStatus === 'PAGO' || Boolean(order.paidAt);

  const compartilhar = async () => {
    setAviso('');
    if (wa && !faixasJaBaixadas(faixas)) copiarTexto(wa.slice(2)).catch(() => {});
    setEstado('baixando');
    try {
      const r = await compartilharFaixas(faixas);
      if (r === 'toque_de_novo') { setEstado('pronto'); setAviso('Músicas prontas — toque de novo para enviar.'); return; }
      setEstado('');
      if (r === 'sem_suporte') setAviso('Este navegador não compartilha arquivos. Use o "Mandar direto pro cliente" ou o Baixar MP3.');
    } catch (err) {
      setEstado('');
      setAviso('Não consegui baixar as músicas. Tente de novo.');
    }
  };

  const linkDireto = wa
    ? `https://wa.me/${wa}?text=${encodeURIComponent(mensagemComMusicas({
      cliente: order.customerName && order.customerName !== 'Cliente' ? order.customerName : '',
      homenageado: order.honoreeName,
      links: faixas.map((f) => `${DOMINIO_CANONICO}${urlDaFaixa(f, { baixar: true })}`),
      pagina: `${DOMINIO_CANONICO}/entrega?orderId=${encodeURIComponent(order.id)}`,
    }))}`
    : '';

  const pronto = estado === 'pronto' || faixasJaBaixadas(faixas);
  const botao = {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', width: '100%', minHeight: '48px',
    padding: '10px 14px', borderRadius: '12px', fontWeight: 800, fontSize: '0.95rem', cursor: 'pointer', textDecoration: 'none', boxSizing: 'border-box',
  };

  const qtd = faixas.length > 1 ? `as ${faixas.length} músicas` : 'a música';
  const botaoCompartilhar = (
    <button type="button" onClick={compartilhar} disabled={estado === 'baixando'}
      style={{ ...botao, border: '2px solid #16a34a', background: pronto ? '#16a34a' : '#f0fdf4', color: pronto ? '#fff' : '#166534', opacity: estado === 'baixando' ? 0.7 : 1 }}>
      {estado === 'baixando' ? `Baixando ${qtd}…` : pronto ? `Enviar ${qtd}` : `🔗 Compartilhar ${qtd}`}
    </button>
  );
  const recado = aviso && <div role="status" style={{ fontSize: '0.85rem', color: '#b45309', fontWeight: 600 }}>{aviso}</div>;

  if (compacto) return <div style={{ display: 'grid', gap: '8px', marginTop: '8px' }}>{botaoCompartilhar}{recado}</div>;

  return (
    <div className="admin-card-responsive" style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '16px', marginBottom: '16px', display: 'grid', gap: '10px' }}>
      <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>📲 Mandar as músicas para o cliente</h3>
      {!pago && (
        <div style={{ padding: '8px 10px', borderRadius: '10px', background: '#fef3c7', color: '#92400e', fontSize: '0.85rem', fontWeight: 600 }}>
          ⚠️ Este pedido ainda não está pago.
        </div>
      )}
      {botaoCompartilhar}
      {wa ? (
        <a href={linkDireto} target="_blank" rel="noopener noreferrer"
          style={{ ...botao, border: 'none', background: '#25D366', color: '#062e16' }}>
          💬 Mandar direto pro cliente (WhatsApp)
        </a>
      ) : (
        <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b' }}>Sem WhatsApp válido no pedido para mandar direto.</p>
      )}
      <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748b', lineHeight: 1.45 }}>
        <strong>Compartilhar</strong> manda os arquivos MP3 (o número do cliente já vai copiado para colar na busca do WhatsApp).{' '}
        <strong>Mandar direto</strong> abre a conversa do cliente com o agradecimento e os links das músicas para baixar — é só tocar em enviar.
      </p>
      {recado}
    </div>
  );
}
