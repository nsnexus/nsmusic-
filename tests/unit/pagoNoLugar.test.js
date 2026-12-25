import { describe, it, expect } from 'vitest';
import { pagoNoLugar } from '@/lib/pagoNoLugar.js';
import { referenciaDePedido } from '@/lib/atendimentoChip.js';
import { podeMexer } from '@/lib/ajusteAtendente.js';

const p = (id, criado, pagoEm, honoreeName = 'Lena') => ({ id, honoreeName, createdAt: `2026-12-${criado}:00Z`, paymentStatus: pagoEm ? 'PAGO' : 'AGUARDANDO_PAGAMENTO', ...(pagoEm ? { paidAt: `2026-12-${pagoEm}:00Z` } : {}) });

describe('Pix que caiu em outro pedido', () => {
  const citado = p('b', '24T22:33');
  it('pedido mais antigo, pago depois que o citado já existia', () => {
    expect(pagoNoLugar(citado, [citado, p('a', '24T22:21', '24T22:44')])?.id).toBe('a');
  });
  it('compra antiga não conta como o pagamento de agora', () => {
    expect(pagoNoLugar(citado, [citado, p('a', '20T10:00', '20T10:05')])).toBeNull();
  });
  it('com dois pagos, prefere o da mesma pessoa homenageada', () => {
    expect(pagoNoLugar(citado, [p('x', '24T22:40', '24T22:50', 'Ana'), p('a', '24T22:21', '24T22:44')])?.id).toBe('a');
  });
  it('pedido citado já pago: nada a procurar', () => {
    const ok = p('b', '24T22:33', '24T22:40');
    expect(pagoNoLugar(ok, [p('a', '24T22:35', '24T22:44')])).toBeNull();
  });
});

describe('link colado no lugar do código', () => {
  const link = 'https://nsmusic.ia.br/entrega?orderId=AbCdEfGhIjKlMnOpQrSt';
  it('acha o pedido e confirma que é da pessoa', () => {
    expect(referenciaDePedido(`olha ${link}`)).toBe('AbCdEfGhIjKlMnOpQrSt');
    expect(podeMexer({ id: 'AbCdEfGhIjKlMnOpQrSt' }, { textoCliente: link })).toBe(true);
    expect(podeMexer({ id: 'OutroPedidoQualquer1' }, { textoCliente: link })).toBe(false);
  });
});
