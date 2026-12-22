import { describe, it, expect, vi, beforeEach } from 'vitest';

const enviados = [];
const anexos = [];
let estado = {};
const pedidoPago = { id: 'p1', orderNumber: 'NS-AB12', customerName: 'Maria', honoreeName: 'Ivone', paymentStatus: 'PAGAMENTO_APROVADO', audioFiles: ['https://cdn/v1.mp3', 'https://cdn/v2.mp3'] };
let pedidoAtual = pedidoPago;

let suporteResposta = { atendido: false };
let temPedidoNoNumero = true;
vi.mock('@/lib/agentSuporte.js', () => ({
  tentarAtenderSuporte: async (_t, _m, _e, { pedidoId } = {}) => (temPedidoNoNumero || pedidoId ? suporteResposta : { atendido: false }),
  classificarIntencao: async () => ({ intencao: 'NAO_CONSIGO_BAIXAR', detalhe: '' }),
  DICA_NAVEGADOR: 'dica',
}));
vi.mock('@/lib/agentTools.js', () => ({
  carregarContextoDoCliente: async () => (temPedidoNoNumero ? { ok: true, temPedido: true, pedido: pedidoAtual, resumo: {} } : { ok: true, temPedido: false }),
  regerarMusica: async () => ({ ok: true }),
  montarLinksDaMusica: (p) => ({ temMusica: true, linkEntrega: `https://nsmusic.ia.br/entrega?orderId=${p.id}`, downloads: ['d1', 'd2'] }),
}));
vi.mock('@/lib/orderLookup.js', () => ({
  findOrderByIdOrNumber: async (ref) => (temPedidoNoNumero || /NS-AB12|p1/.test(ref) ? pedidoAtual : null),
  findOrdersByPhone: async (tel) => (String(tel).endsWith('88887777') ? [pedidoAtual] : []),
}));
vi.mock('@/lib/frotaWhatsapp.js', () => ({
  avisosNaFila: async () => [], tirarDaFila: async () => {}, telefoneCanonico: (t) => t,
  responderMidiaPeloChip: async (_env, _tel, midia) => { anexos.push(midia); return { success: true }; },
  responderPeloChip: async (_env, _tel, texto) => { enviados.push(texto); return { success: true }; },
  presencaPeloChip: async () => true,
  baixarMidiaRecebida: async () => midiaRecebida,
  enviarPeloChipId: async (_env, _chip, para, conteudo) => { aoDono.push({ para, ...conteudo }); return { success: true }; },
  carregarFrota: async () => ({ frota: { segredo: '' } }),
}));
let pausado = false;
const chavesFotos = new Set();
vi.mock('@/lib/whatsappAgent.js', () => ({ pauseAgentForPhone: async () => {}, isAgentPausedForPhone: async () => pausado, resumeAgentForPhone: async () => { pausado = false; } }));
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
      insert: async ({ chave }) => { if (chavesFotos.has(chave)) return { error: { code: '23505' } }; chavesFotos.add(chave); return {}; },
    }),
  }),
}));
let midiaRecebida = null;
let lido = null;
let conferencia = { pagos: [], pendentes: [], erro: false };
const aoDono = [];
vi.mock('@/lib/ajustePago.js', () => ({ conferirAjustesPendentes: async () => conferencia }));
vi.mock('@/lib/receiptVerification.js', () => ({ extractReceiptData: async () => lido }));
vi.mock('@/lib/humanizar.js', () => ({ dormir: async () => {}, entre: () => 0, variar: (a) => a[0] }));

const { atenderMensagemNoChip, atenderFotoNoChip } = await import('@/lib/atendimentoChip');

beforeEach(() => { enviados.length = 0; anexos.length = 0; estado = {}; pedidoAtual = pedidoPago; suporteResposta = { atendido: false }; temPedidoNoNumero = true; pausado = false; chavesFotos.clear(); midiaRecebida = null; lido = null; conferencia = { pagos: [], pendentes: [], erro: false }; aoDono.length = 0; });

describe('chip: menu e anexos', () => {
  it('"oi" mostra o menu; "2" manda os dois MP3 para baixar', async () => {
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'oi' })).toBe('menu');
    expect(enviados[0]).toContain('2️⃣');
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: '2' })).toBe('mandou_mp3');
    expect(anexos.map((a) => a.tipo)).toEqual(['documento', 'documento']);
    expect(anexos[0].url).toBe('https://cdn/v1.mp3');
  });

  it('vindo do chat do site mostra o menu daquele pedido, sem despejar links', async () => {
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'Olá! Vim do chat de suporte do site. Pedido NS-AB12' })).toBe('menu');
    expect(enviados[0]).toContain('NS-AB12');
  });

  it('botão do site + "já fiz o pagamento" na mesma leva: responde o pagamento, sem menu', async () => {
    suporteResposta = { atendido: true, resposta: 'Seu pagamento está confirmado sim! ✅' };
    const r = await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'Olá! Vim do chat de suporte do site. Pedido NS-AB12\nJá fiz o pagamento por pix' });
    expect(r).not.toBe('menu');
    expect(enviados).toEqual(['Seu pagamento está confirmado sim! ✅']);
  });

  it('"Obrigado" ganha resposta calorosa uma vez; o segundo agradecimento e o "ok" ficam sem resposta', async () => {
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'Obrigado' })).toBe('agradeceu');
    expect(enviados[0]).toMatch(/Imagina, Maria!.*Ivone/);
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'Só tô agradecendo pela música' })).toBe('silencio_agradeceu');
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'ok 👍' })).toBe('silencio_ok');
    expect(enviados).toHaveLength(1);
  });

  it('"Tudo bem? Como posso te ajudar?" não se repete', async () => {
    suporteResposta = { atendido: true, generico: true, resposta: 'Oi, Maria! Tudo bem? Como posso te ajudar?' };
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'hmm deixa eu ver uma coisa' })).toBe('respondeu_generico');
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'então né' })).toBe('silencio_generico');
    expect(enviados).toHaveLength(1);
  });

  it('pagou e o banco não achou: pede o comprovante e fica esperando', async () => {
    suporteResposta = { atendido: true, pedirComprovante: true, pedidoId: 'p1', resposta: 'Me manda o comprovante' };
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'já paguei' })).toBe('pediu_comprovante');
    expect(estado.aguardando).toBe('comprovante');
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

  it('número sem pedido: não manda criar música; pergunta o pedido e retoma o que o cliente pediu', async () => {
    temPedidoNoNumero = false;
    expect(await atenderMensagemNoChip({ telefone: '5584910877040', texto: 'Não consegui baixar' })).toBe('perguntou_pedido');
    expect(enviados.at(-1)).toContain('código do pedido');
    expect(enviados.join(' ')).not.toContain('criar');
    suporteResposta = { atendido: true, resposta: 'links', respostaComAnexo: 'Te mando os arquivos aqui mesmo', anexarMusicas: 'documento' };
    expect(await atenderMensagemNoChip({ telefone: '5584910877040', texto: 'meu número no site é (11) 98888-7777' })).toBe('respondeu');
    expect(enviados.some((t) => t.includes('Achei!'))).toBe(true);
    expect(anexos.map((a) => a.tipo)).toEqual(['documento', 'documento']);
  });

  it('opção 1 com pedido pago manda as músicas em áudio + o link do pedido', async () => {
    await atenderMensagemNoChip({ telefone: '5511999990000', texto: 'oi' });
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: '1' })).toBe('mandou_pedido');
    expect(anexos.map((a) => a.tipo)).toEqual(['audio', 'audio']);
    expect(enviados.at(-1)).toContain('https://nsmusic.ia.br/entrega?orderId=p1');
    expect(enviados.at(-1)).toContain('instagram.com/_nsmusic');
    expect(enviados.at(-1)).toContain('nsmusic.ia.br');
  });

  it('robô pausado: ignora conversa comum, mas responde o botão do site com o código do pedido', async () => {
    pausado = true;
    expect(await atenderMensagemNoChip({ telefone: '5511987337279', texto: 'oi' })).toBe('pausado');
    expect(await atenderMensagemNoChip({ telefone: '5511987337279', texto: 'Oi! Quero receber minha música 🎵 (pedido NS-AB12)' })).toBe('mandou_pedido');
    expect(pausado).toBe(false);
  });

  it('leva de fotos com pedido pago: uma resposta só, sobre o vídeo', async () => {
    const r = await Promise.all([1, 2, 3, 4].map(() => atenderFotoNoChip({ telefone: '5548882234650' })));
    expect(r.filter((x) => x === 'fotos_video')).toHaveLength(1);
    expect(r.filter((x) => x === 'fotos_ja_respondidas')).toHaveLength(3);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toContain('Vídeo');
  });
});

describe('chip: ajuste pago', () => {
  const MSG = 'Olá! Paguei o ajuste da música do pedido NS-AB12 e ainda não começou. Vou mandar o comprovante.';
  const foto = (tel) => atenderFotoNoChip({ telefone: tel, chipId: 'c1', dados: {} });
  const comprovante = (identificador) => { midiaRecebida = { base64: 'AAAA', mimetype: 'image/jpeg' }; lido = { valor: 1.99, e2eId: null, identificador }; };

  it('"paguei o ajuste" confere no banco e não despeja as músicas', async () => {
    conferencia = { pagos: [], pendentes: ['T1'], erro: false };
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: MSG })).toBe('ajuste_pediu_comprovante');
    expect(estado.aguardando).toBe('comprovante_ajuste');
    expect(anexos).toHaveLength(0);
  });

  it('ajuste confirmado no banco: avisa que a versão nova está sendo gravada', async () => {
    conferencia = { pagos: ['T1'], pendentes: [], erro: false };
    expect(await atenderMensagemNoChip({ telefone: '5511999990000', texto: MSG })).toBe('ajuste_confirmado');
    expect(enviados[0]).toContain('versão nova');
  });

  it('comprovante do ajuste já aplicado não vira "foto para vídeo"', async () => {
    pedidoAtual = { ...pedidoPago, ajustesAplicados: [{ ok: true, txid: 'ABC0I1' }] };
    estado = { pedidoId: 'p1' };
    comprovante('abcOl1'.replace('l', 'I'));
    expect(await foto('5511999990000')).toBe('ajuste_comprovante_antigo');
    expect(enviados[0]).not.toContain('fotos');
  });

  it('comprovante que o banco não mostra vai para o dono conferir', async () => {
    conferencia = { pagos: [], pendentes: ['T2'], erro: false };
    estado = { pedidoId: 'p1', aguardando: 'comprovante_ajuste' };
    comprovante('OUTRO');
    expect(await foto('5511999990000')).toBe('ajuste_comprovante_para_o_dono');
    expect(aoDono.some((m) => m.texto?.includes('AJUSTE'))).toBe(true);
  });

  it('foto comum em pedido pago continua sendo foto para o vídeo', async () => {
    estado = { pedidoId: 'p1' };
    midiaRecebida = { base64: 'AAAA', mimetype: 'image/jpeg' };
    lido = { valor: null, e2eId: null, identificador: null };
    expect(await foto('5511999990000')).toBe('fotos_video');
  });
});
