import { describe, it, expect, vi, beforeEach } from 'vitest';

let estado = {};
let pausado = false;
let suporteResposta = { atendido: false };
const pedidoPago = {
  id: 'ord1',
  orderNumber: 'NS-AUTO1',
  customerName: 'Ana',
  honoreeName: 'Carlos',
  paymentStatus: 'PAGAMENTO_APROVADO',
  audioFiles: ['https://cdn/v1.mp3', 'https://cdn/v2.mp3'],
};

vi.mock('@/lib/agentSuporte.js', () => ({
  tentarAtenderSuporte: async () => suporteResposta,
  classificarIntencao: async () => ({ intencao: 'OUTRO', detalhe: '' }),
  DICA_NAVEGADOR: 'dica',
}));
vi.mock('@/lib/agentTools.js', () => ({
  carregarContextoDoCliente: async () => ({ ok: true, temPedido: true, pedido: pedidoPago, resumo: { linkEntrega: 'https://nsmusic.ia.br/entrega?orderId=ord1' } }),
  regerarMusica: async () => ({ ok: true }),
  montarLinksDaMusica: (p) => ({ temMusica: true, linkEntrega: `https://nsmusic.ia.br/entrega?orderId=${p.id}`, downloads: ['https://dl/1', 'https://dl/2'] }),
}));
vi.mock('@/lib/orderLookup.js', () => ({
  findOrderByIdOrNumber: async (ref) => (/NS-AUTO1|ord1/.test(String(ref)) ? pedidoPago : null),
  findOrdersByPhone: async (t) => (String(t).endsWith('00000000') ? [] : [pedidoPago]),
}));
vi.mock('@/lib/whatsappAgent.js', () => ({
  isAgentPausedForPhone: async () => pausado,
  pauseAgentForPhone: async () => { pausado = true; },
}));
vi.mock('@/lib/ajustePago.js', () => ({
  conferirAjustesPendentes: async () => ({ pagos: [], pendentes: [], erro: false }),
}));
vi.mock('@/lib/whatsapp.js', () => ({
  resolveCriarUrl: () => 'https://nsmusic.ia.br/criar',
}));
vi.mock('@/lib/supabase-edge.js', () => ({
  getSupabaseEdge: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { valor: estado } }) }) }),
      upsert: async ({ valor }) => { estado = valor; return {}; },
    }),
  }),
}));

const { tipoDeMidia, lerPayloadAutoResponder, processarAutoResponder } = await import('@/lib/autoresponderHandler.js');

beforeEach(() => {
  estado = {};
  pausado = false;
  suporteResposta = { atendido: false };
});

describe('AutoResponder for WA handler', () => {
  it('normaliza payload oficial do AutoResponder', () => {
    const p = lerPayloadAutoResponder({
      query: { sender: '+55 (11) 98888-7777', message: 'Cadê minha música?', isGroup: false },
    });
    expect(p.telefone).toBe('5511988887777');
    expect(p.message).toBe('Cadê minha música?');
    expect(p.isGroup).toBe(false);
  });

  it('ignora grupos e confirmações simples como ok', async () => {
    expect(await processarAutoResponder({ query: { sender: '+5511999990000', message: 'oi', isGroup: true } })).toEqual({ replies: [] });
    expect(await processarAutoResponder({ query: { sender: '+5511999990000', message: 'ok 👍', isGroup: false } })).toEqual({ replies: [] });
  });

  it('responde só o WhatsApp Business, nunca o pessoal', async () => {
    const de = (messengerPackageName) => processarAutoResponder({ messengerPackageName, query: { sender: '+5511999990000', message: 'meu pedido é NS-AUTO1' } });
    expect(await de('com.whatsapp')).toEqual({ replies: [] });
    expect((await de('com.whatsapp.w4b')).replies).toHaveLength(1);
  });

  it('responde mensagem de teste do app', async () => {
    const r = await processarAutoResponder({ query: { sender: 'Tester', message: 'Test', isTestMessage: true } });
    expect(r.replies).toHaveLength(1);
    expect(r.replies[0].message).toContain('NS Music');
  });

  it('devolve links diretos quando cliente manda código do pedido', async () => {
    const r = await processarAutoResponder({ query: { sender: '+5511999990000', message: 'meu pedido é NS-AUTO1' } });
    expect(r.replies).toHaveLength(1);
    expect(r.replies[0].message).toContain('https://dl/1');
    expect(r.replies[0].message).toContain('https://nsmusic.ia.br/entrega?orderId=ord1');
  });

  it('contato salvo com nome: aceita o telefone que o próprio robô pediu', async () => {
    const enviar = async (message) => (await processarAutoResponder({ query: { sender: 'Ana Cliente', message } })).replies[0]?.message;
    expect(await enviar('oi')).toContain('número de WhatsApp');
    expect(await enviar('11 98888-7777')).toContain('https://dl/1');
    expect(await enviar('11 90000-0000')).toContain('Não achei');
    expect(await enviar('🎤 Mensagem de voz (0:12)')).toContain('não consigo ouvir');
  });

  it('comprovante: foto depois do pedido de comprovante passa para gente e pausa o robô', async () => {
    const q = (message) => processarAutoResponder({ query: { sender: '+5511999990000', message } });
    suporteResposta = { atendido: true, pedirComprovante: true, resposta: 'Me manda o comprovante' };
    await q('já paguei');
    expect(estado.aguardando).toBe('comprovante');
    expect((await q('📷 Foto')).replies[0].message).toContain('equipe conferir');
    expect(pausado).toBe(true);
    expect((await q('e aí?')).replies).toEqual([]);
  });

  it('reconhece mídia sem confundir com conversa', () => {
    expect(tipoDeMidia('📄 comprovante.pdf')).toBe('arquivo');
    expect(tipoDeMidia('Áudio')).toBe('audio');
    expect(tipoDeMidia('💟 Figurinha')).toBe('figurinha');
    expect(tipoDeMidia('foto da minha mãe no vídeo, como faço?')).toBe('');
    expect(tipoDeMidia('o áudio não toca')).toBe('');
  });

  it('reaproveita resposta da IA de suporte e salva histórico', async () => {
    suporteResposta = { atendido: true, resposta: 'Já achei seu pedido, Ana! 💜' };
    const r = await processarAutoResponder({ query: { sender: '+5511999990000', message: 'preciso de ajuda' } });
    expect(r.replies).toEqual([{ message: 'Já achei seu pedido, Ana! 💜' }]);
    expect(estado.historico).toHaveLength(2);
  });
});
