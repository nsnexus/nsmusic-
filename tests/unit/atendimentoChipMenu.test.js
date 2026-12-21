import { describe, it, expect, vi, beforeEach } from 'vitest';

const enviados = [];
const anexos = [];
let estado = {};
const pedidoPago = { id: 'p1', orderNumber: 'NS-AB12', customerName: 'Maria', honoreeName: 'Ivone', paymentStatus: 'PAGAMENTO_APROVADO', audioFiles: ['https://cdn/v1.mp3', 'https://cdn/v2.mp3'] };
let pedidoAtual = pedidoPago;

vi.mock('@/lib/agentSuporte.js', () => ({ tentarAtenderSuporte: async () => ({ atendido: false }), DICA_NAVEGADOR: 'dica' }));
vi.mock('@/lib/agentTools.js', () => ({
  carregarContextoDoCliente: async () => ({ ok: true, temPedido: true, pedido: pedidoAtual, resumo: {} }),
  regerarMusica: async () => ({ ok: true }),
  montarLinksDaMusica: (p) => ({ temMusica: true, linkEntrega: `https://nsmusic.ia.br/entrega?orderId=${p.id}`, downloads: ['d1', 'd2'] }),
}));
vi.mock('@/lib/orderLookup.js', () => ({ findOrderByIdOrNumber: async () => pedidoAtual }));
vi.mock('@/lib/frotaWhatsapp.js', () => ({
  avisosNaFila: async () => [], tirarDaFila: async () => {}, telefoneCanonico: (t) => t,
  responderMidiaPeloChip: async (_env, _tel, midia) => { anexos.push(midia); return { success: true }; },
}));
vi.mock('@/lib/whatsappAgent.js', () => ({ pauseAgentForPhone: async () => {}, isAgentPausedForPhone: async () => false }));
vi.mock('@/lib/whatsapp.js', () => ({
  sendWhatsAppTextMessage: async (_t, texto) => { enviados.push(texto); return { success: true }; },
  sendWhatsAppPresence: async () => {}, resolveCriarUrl: () => 'https://nsmusic.ia.br/criar', getEvolutionConfig: async () => ({ baseUrl: 'x', token: 'y' }),
}));
vi.mock('@/lib/configSite.js', () => ({ lerConfigSite: async () => ({}), normalizarNumeroWhatsapp: () => '', WHATSAPP_SUPORTE_PADRAO: '5594000000000' }));
vi.mock('@/lib/supabase-edge.js', () => ({
  getSupabaseEdge: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { valor: estado } }) }) }),
      upsert: async ({ valor }) => { estado = valor; return {}; },
    }),
  }),
}));
vi.mock('@/lib/humanizar.js', () => ({ dormir: async () => {}, entre: () => 0 }));

const { atenderMensagemNoChip } = await import('@/lib/atendimentoChip');

beforeEach(() => { enviados.length = 0; anexos.length = 0; estado = {}; pedidoAtual = pedidoPago; });

describe('chip: menu e anexos', () => {
  it('"oi" mostra o menu; "2" manda as duas músicas em áudio', async () => {
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'oi' })).toBe('menu');
    expect(enviados[0]).toContain('2️⃣');
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: '2' })).toBe('mandou_audio');
    expect(anexos.map((a) => a.tipo)).toEqual(['audio', 'audio']);
    expect(anexos[0].url).toBe('https://cdn/v1.mp3');
  });

  it('vindo do chat do site mostra o menu daquele pedido, sem despejar links', async () => {
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'Olá! Vim do chat de suporte do site. Pedido NS-AB12' })).toBe('menu');
    expect(enviados[0]).toContain('NS-AB12');
  });

  it('"manda o mp3" manda os arquivos; pedido sem pagamento recebe o link da prévia', async () => {
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'me manda o mp3 por favor' })).toBe('mandou_mp3');
    expect(anexos.every((a) => a.tipo === 'documento')).toBe(true);
    pedidoAtual = { ...pedidoPago, paymentStatus: 'AGUARDANDO_PAGAMENTO' };
    anexos.length = 0;
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'manda em áudio' })).toBe('nao_pago');
    expect(anexos).toHaveLength(0);
  });

  it('opção 6 passa para o ADM', async () => {
    await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'menu' });
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: '6' })).toBe('adm');
  });
});
