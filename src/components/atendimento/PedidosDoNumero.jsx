'use client';

// Pedidos do mesmo telefone do pedido buscado, separados em pagos e não pagos (pedido do dono
// 19/12/2026: cliente manda comprovante citando um pedido NÃO pago que é de outra música). Tocar num
// pedido da lista busca por ele.
function quando(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function Linha({ p, onBuscar }) {
  return (
    <button type="button" onClick={() => onBuscar(p.numero)}
      style={{
        display: 'flex', justifyContent: 'space-between', gap: '8px', width: '100%', textAlign: 'left',
        padding: '9px 10px', borderRadius: '10px', border: p.buscado ? '1px solid #60a5fa' : '1px solid #1e2a47',
        background: p.buscado ? '#0c1f3d' : '#0b1324', color: '#e2e8f0', fontSize: '0.84rem', cursor: 'pointer',
      }}>
      <span style={{ minWidth: 0 }}>
        <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {p.homenageado || 'Sem nome'}{p.buscado ? ' · este' : ''}
        </strong>
        <span style={{ color: '#94a3b8', fontSize: '0.76rem' }}>{p.numero}</span>
      </span>
      <span style={{ color: '#94a3b8', fontSize: '0.74rem', whiteSpace: 'nowrap', textAlign: 'right' }}>
        {p.pago ? `pago ${quando(p.pagoEm || p.criadoEm)}` : `criado ${quando(p.criadoEm)}`}
        {!p.temMusica ? <><br />sem música</> : null}
      </span>
    </button>
  );
}

export default function PedidosDoNumero({ resumo, onBuscar }) {
  if (!resumo || resumo.total < 2) return null;
  return (
    <div style={{ padding: '12px', borderRadius: '12px', background: '#0f172a', border: '1px solid #334155', display: 'grid', gap: '10px' }}>
      <strong style={{ fontSize: '0.92rem', color: '#f8fafc' }}>📱 Este número tem {resumo.total} pedidos</strong>
      {resumo.alerta && (
        <div role="alert" style={{ padding: '10px', borderRadius: '10px', background: '#3f1d1d', color: '#fecaca', fontSize: '0.84rem', lineHeight: 1.45 }}>
          ⚠️ <strong>O pedido buscado NÃO está pago</strong>, mas este cliente tem pedido pago. Confira se o comprovante não é de outra música antes de liberar.
        </div>
      )}
      <div style={{ display: 'grid', gap: '6px' }}>
        <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#4ade80', textTransform: 'uppercase' }}>✅ Pagos ({resumo.pagos.length})</span>
        {resumo.pagos.length === 0 && <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Nenhum pedido pago.</span>}
        {resumo.pagos.map((p) => <Linha key={p.id} p={p} onBuscar={onBuscar} />)}
      </div>
      <div style={{ display: 'grid', gap: '6px' }}>
        <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#fbbf24', textTransform: 'uppercase' }}>⏳ Não pagos ({resumo.naoPagos.length})</span>
        {resumo.naoPagos.length === 0 && <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Nenhum pedido em aberto.</span>}
        {resumo.naoPagos.map((p) => <Linha key={p.id} p={p} onBuscar={onBuscar} />)}
      </div>
    </div>
  );
}
