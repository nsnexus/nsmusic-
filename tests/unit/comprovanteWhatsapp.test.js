import { describe, it, expect, vi } from 'vitest';
import { imagemDoApp, precisaLerFoto, lerFotoDoCliente } from '@/lib/comprovanteWhatsapp.js';

const foto = { mime: 'image/jpeg', base64: 'x' };
const aberto = { id: 'p1', honoreeName: 'Lena', paymentStatus: 'AGUARDANDO_PAGAMENTO' };
const E2E = `E${'1'.repeat(20)}abcdefghijk`;
const lido = (x) => ({ valor: 9.99, e2eId: null, recebedor: 'NSNEXUS', pagador: 'Juliana', agendado: false, ...x });
const rodar = (leitura, deps = {}, pedidos = [aberto]) => lerFotoDoCliente(foto, pedidos, {}, {
  ler: async () => leitura,
  consultarPix: async () => null,
  pedidoDoTxid: async () => '',
  getOrder: async () => null,
  conferir: async () => ({ ok: true, estado: 'ainda_nao_pago' }),
  ...deps,
});

describe('foto do cliente no WhatsApp', () => {
  it('só aceita imagem válida do app', () => {
    const base64 = 'A'.repeat(400);
    expect(imagemDoApp({ imagem: { mime: 'image/jpeg', base64 } })).toEqual({ mime: 'image/jpeg', base64 });
    expect(imagemDoApp({ imagem: { mime: 'text/html', base64 } })).toBeNull();
    expect(imagemDoApp({ imagem: { mime: 'image/jpeg', base64: '<script>'.repeat(50) } })).toBeNull();
    expect(imagemDoApp({})).toBeNull();
  });
  it('com tudo pago não lê: é foto para o vídeo', () => {
    expect(precisaLerFoto([{ ...aberto, paymentStatus: 'PAGO' }], false)).toBe(false);
    expect(precisaLerFoto([aberto], false)).toBe(true);
  });
  it('acha pelo ID do Pix e entrega o pedido certo', async () => {
    const t = await rodar(lido({ e2eId: E2E }), {
      consultarPix: async () => ({ txid: 't', valor: 9.99, devolvido: 0 }),
      pedidoDoTxid: async () => 'p1',
      getOrder: async () => aberto,
      conferir: async () => ({ ok: true, estado: 'liberado_agora' }),
    });
    expect(t).toMatch(/CONFIRMOU este Pix: é do pedido p1/);
  });
  it('Pix de pedido de outro número não é entregue aqui', async () => {
    const t = await rodar(lido({ e2eId: E2E }), {
      consultarPix: async () => ({ txid: 't', valor: 9.99, devolvido: 0 }),
      pedidoDoTxid: async () => 'outro',
      getOrder: async () => ({ ...aberto, id: 'outro', paymentStatus: 'PAGO' }),
    });
    expect(t).toMatch(/OUTRO número/);
    expect(t).not.toMatch(/mandar_musicas/);
  });
  it('comprovante bonito sem o banco confirmar nunca libera', async () => {
    const t = await rodar(lido());
    expect(t).toMatch(/banco ainda não mostra/);
    expect(t).not.toMatch(/CONFIRMOU/);
  });
  it('pago para outra pessoa: avisa quem recebeu', async () => {
    expect(await rodar(lido({ recebedor: 'Loja da Maria' }))).toMatch(/RECEBEU foi "Loja da Maria"/);
  });
  it('nome do pagador lido como recebedor não vira acusação', async () => {
    expect(await rodar(lido({ recebedor: 'Juliana de Moraes', pagador: 'Juliana de Moraes' }))).not.toMatch(/RECEBEU/);
    expect(await rodar(lido({ recebedor: null }))).not.toMatch(/RECEBEU/);
  });
  it('banco fora do ar não vira "não caiu"', async () => {
    expect(await rodar(lido({ recebedor: 'Outro' }), { conferir: async () => ({ ok: false }) })).toMatch(/banco não respondeu/);
  });
  it('agendado, foto comum e leitura com erro', async () => {
    expect(await rodar(lido({ agendado: true }))).toMatch(/AGENDADO/);
    expect(await rodar({ valor: null, e2eId: null, recebedor: null })).toMatch(/^\[FOTO ABERTA\]/);
    expect(await rodar(null, { ler: vi.fn(async () => { throw new Error('x'); }) })).toBe('');
  });
});
