import { describe, expect, it, vi } from 'vitest';
import { temAcessoVoz } from '../../src/lib/acessoVoz.js';

const base = { id: 'p1', paymentStatus: 'PAGAMENTO_APROVADO', customerPhone: '5594999990000' };
const buscar = (r) => ({ buscar: vi.fn(async () => r) });

describe('voz paga vale para a compra inteira', () => {
  it('paga no próprio pedido ou na música ligada (principal/bônus)', async () => {
    expect(await temAcessoVoz({ ...base, customVoiceAddonPaid: true })).toBe(true);
    expect(await temAcessoVoz(base, { id: 'b1', extras: { customVoiceAddonPaid: true } })).toBe(true);
  });
  it('Pacote Família: vale a voz paga em outro pedido do mesmo telefone', async () => {
    expect(await temAcessoVoz({ ...base, geracoesExtras: 10 }, null, {}, buscar(true))).toBe(true);
    expect(await temAcessoVoz({ ...base, familiaOrderId: 'f1' }, null, {}, buscar(true))).toBe(true);
    expect(await temAcessoVoz({ ...base, familiaOrderId: 'f1' }, null, {}, buscar(false))).toBe(false);
    expect(await temAcessoVoz(base, { id: 'f1', geracoesExtras: 10 }, {}, buscar(true))).toBe(true);
  });
  it('sem Pacote Família não procura no telefone; pedido não pago não ganha a voz', async () => {
    const b = buscar(true);
    expect(await temAcessoVoz(base, null, {}, b)).toBe(false);
    expect(await temAcessoVoz({ ...base, paymentStatus: 'AGUARDANDO_PAGAMENTO', familiaOrderId: 'f1' }, { customVoiceAddonPaid: true }, {}, b)).toBe(false);
    expect(b.buscar).not.toHaveBeenCalled();
  });
  it('banco falhou: não libera nem derruba a página', async () => {
    expect(await temAcessoVoz({ ...base, familiaOrderId: 'f1' }, null, {}, { buscar: async () => { throw new Error('x'); } })).toBe(false);
  });
});
