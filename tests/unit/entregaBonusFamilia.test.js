import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DeliveryExperience from '../../src/components/delivery/DeliveryExperience.jsx';

const pedido = (extra = {}) => ({
  id: 'P1', honoreeName: 'Ana', customerName: 'Bia', paymentStatus: 'PAGAMENTO_APROVADO',
  productionStatus: 'CONCLUIDO', audioFiles: ['a.mp3', 'b.mp3'], ...extra,
});
const tela = (order) => renderToStaticMarkup(createElement(DeliveryExperience, {
  order, orderId: order.id, paid: true, firstGenOrder: order, supportUrl: '#',
  tracks: ['a.mp3', 'b.mp3'], firstGenTracks: ['a.mp3', 'b.mp3'],
}));

describe('aviso de música bônus na entrega', () => {
  it('não aparece na geração extra do Pacote Família', () => {
    for (const extra of [
      { paidSku: 'geracao_extra_familia', familiaOrderId: 'F1', segundaGeracaoDisponivel: false },
      { extras: { familiaOrderId: 'F1' } },
    ]) {
      const html = tela(pedido(extra));
      expect(html).toContain('Ana');
      expect(html).not.toMatch(/m[úu]sica b[ôo]nus/i);
    }
  });

  it('continua aparecendo na compra normal e no pedido principal do pacote', () => {
    expect(tela(pedido({ paidSku: 'musica' }))).toContain('Você tem 1 música bônus grátis!');
    expect(tela(pedido({ paidSku: 'combo_familia', geracoesExtras: 10, geracoesExtrasPedidos: [] }))).toContain('Você tem 1 música bônus grátis!');
  });
});
