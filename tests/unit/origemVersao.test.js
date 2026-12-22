import { describe, it, expect, vi } from 'vitest';
import { origemDaVersao, comGeracaoRegistrada, registrarGeracao } from '@/lib/origemVersao';

const pedido = {
  ajustesAplicados: [{ taskId: 't2', tipo: 'letra', instrucao: 'troca João por Pedro', valor: 4.9, txid: 'tx' }],
  geracoesPeloPainel: [{ taskId: 't3' }],
  geracoesRegistradas: [{ taskId: 't4', por: 'bot', tipo: 'ritmo', estilo: 'Forró', pedido: 'quero em forró' }],
};

describe('quem fez cada versão', () => {
  it('ajuste pago no chat: bot, com o que o cliente escreveu', () => {
    expect(origemDaVersao({ version: 2, taskId: 't2' }, pedido)).toMatchObject({ por: 'bot', tipo: 'letra', pedido: 'troca João por Pedro', txid: 'tx' });
  });
  it('gerada pelo painel e MP3 manual: dono', () => {
    expect(origemDaVersao({ version: 3, taskId: 't3' }, pedido).por).toBe('painel');
    expect(origemDaVersao({ version: 3, taskId: 'manual_1' }, pedido)).toEqual({ por: 'painel', tipo: 'mp3' });
  });
  it('ajuste grátis no WhatsApp: bot, com ritmo e pedido', () => {
    expect(origemDaVersao({ version: 4, taskId: 't4' }, pedido)).toMatchObject({ por: 'bot', estilo: 'Forró', pedido: 'quero em forró' });
  });
  it('falhou e foi refeita sozinha: continua sendo de quem pediu', () => {
    expect(origemDaVersao({ version: 5, taskId: 't9' }, pedido, { t9: 't8', t8: 't2' }).tipo).toBe('letra');
    expect(origemDaVersao({ version: 5, taskId: 'a' }, pedido, { a: 'b', b: 'a' })).toEqual({ por: null });
  });
  it('sem registro: só a primeira é do cliente, as outras ficam sem dono', () => {
    expect(origemDaVersao({ version: 1, taskId: 'x' }, pedido).por).toBe('cliente');
    expect(origemDaVersao({ version: 2, taskId: 'x' }, pedido).por).toBeNull();
  });
  it('acrescenta sem apagar e falha de banco não estoura', async () => {
    expect(comGeracaoRegistrada(pedido, { taskId: 'n', por: 'auto' })).toHaveLength(2);
    const updateOrder = vi.fn(async () => { throw new Error('fora'); });
    await expect(registrarGeracao('p', { taskId: 'n', por: 'auto' }, {}, { getOrder: async () => pedido, updateOrder })).resolves.toBeUndefined();
    expect(updateOrder.mock.calls[0][1].geracoesRegistradas[1].taskId).toBe('n');
  });
});
