// Faixa no topo da página da música enquanto a nova versão grava (ajuste pago ou nova geração).
// Sem ela, quem abria o link logo depois de pagar via só a versão antiga e achava que nada mudou.
export default function AvisoNovaVersao() {
  return (
    <div role="status" style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '14px 16px', margin: '0 0 18px', borderRadius: 14, background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', lineHeight: 1.45 }}>
      <span aria-hidden="true" style={{ fontSize: '1.3rem' }}>🎶</span>
      <span style={{ fontSize: '0.95rem' }}>
        <strong>Sua nova versão está sendo gravada.</strong>{' '}
        Leva só alguns minutinhos e ela aparece aqui sozinha, sem precisar recarregar. Até lá, você ouve a versão anterior.
      </span>
    </div>
  );
}
