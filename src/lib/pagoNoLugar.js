// O cliente diz que pagou o pedido X e o banco não mostra: o Pix caiu em outro pedido dele?
//
// Vale quando o outro foi criado depois de X (refez e pagou o novo) OU quando o Pix do outro caiu
// depois que X já existia. O segundo caso é o do José (24/12/2026): dois pedidos para a Lena, às
// 22:21 e 22:33; pagou o PRIMEIRO às 22:44 e citava o segundo. Só se olhava pedido mais novo.
import { pedidoEhBonus } from './bonusAutomatico.js';

const JANELA_MS = 7 * 24 * 60 * 60 * 1000;
const hora = (v) => Date.parse(v || '') || 0;
const estaPago = (p) => ['PAGAMENTO_APROVADO', 'PAGO'].includes(String(p?.paymentStatus || ''));
const nome = (p) => String(p?.honoreeName || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function pagoNoLugar(pedido, lista = []) {
  if (!pedido?.id || estaPago(pedido)) return null;
  const desde = hora(pedido.createdAt);
  const naJanela = (t) => t >= desde && t - desde <= JANELA_MS;
  const mesmoNome = (p) => Number(Boolean(nome(p)) && nome(p) === nome(pedido));
  return lista
    .filter((p) => p?.id && p.id !== pedido.id && estaPago(p))
    .filter((p) => naJanela(hora(p.createdAt)) || (p.paidAt && naJanela(hora(p.paidAt))))
    .sort((a, b) => Number(pedidoEhBonus(a)) - Number(pedidoEhBonus(b))
      || mesmoNome(b) - mesmoNome(a)
      || hora(b.paidAt || b.createdAt) - hora(a.paidAt || a.createdAt))[0] || null;
}
