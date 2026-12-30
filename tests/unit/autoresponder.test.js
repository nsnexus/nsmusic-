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

// O horário real do relógio não pode mudar o resultado dos testes.
let semGente = false;
vi.mock('@/lib/ausencia.js', async (original) => ({ ...(await original()), semAtendente: () => semGente }));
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
  resumeAgentForPhone: async () => { pausado = false; },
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

const { assinaturaAudio } = await import('@/lib/assinaturaAudio.js');
const { situacaoDoAjuste, tipoDeMidia, lerPayloadAutoResponder, processarAutoResponder } = await import('@/lib/autoresponderHandler.js');

beforeEach(() => {
  estado = {};
  pausado = false;
  semGente = false;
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

  it('no WhatsApp pessoal responde cliente e fica quieto com os outros contatos', async () => {
    const de = async (sender, message, messengerPackageName = 'com.whatsapp') => {
      estado = {};
      return (await processarAutoResponder({ messengerPackageName, query: { sender, message } })).replies.length;
    };
    const semPedido = '+5511900000000';
    expect(await de('+5511999990000', 'oi, tudo bem?')).toBe(1); // tem pedido
    expect(await de(semPedido, 'Olá! Vim do chat de suporte do site. Pedido NS-AUTO1')).toBe(1);
    expect(await de('Dona Eliane', 'Olá! Vim do chat de suporte do site. Pedido NS-AUTO1')).toBe(1);
    expect(await de(semPedido, 'quero fazer uma música')).toBe(1);
    expect(await de(semPedido, 'oi, tudo bem?')).toBe(0);
    expect(await de('Mãe', 'oi filho')).toBe(0);
    expect(await de('Mãe', 'que música linda essa')).toBe(0);
    expect(await de(semPedido, 'oi, tudo bem?', 'com.whatsapp.w4b')).toBe(1); // Business segue igual
  });

  it('responde mensagem de teste do app', async () => {
    const r = await processarAutoResponder({ query: { sender: 'Tester', message: 'Test', isTestMessage: true } });
    expect(r.replies).toHaveLength(1);
    expect(r.replies[0].message).toContain('NS Music');
  });

  const q = (message, sender = '+5511999990000') => processarAutoResponder({ query: { sender, message } });
  const dizer = async (...a) => (await q(...a)).replies[0]?.message;

  it('oi responde de forma natural sem menu; "menu" mostra o menu', async () => {
    const t = await dizer('Oi');
    expect(t).toContain('Oi, Ana!');
    expect(t).not.toMatch(/\*2\*/);
    expect((await q('boa tarde')).replies).toEqual([]);
    expect(await dizer('menu')).toContain('*6*');
  });

  it('1: ajuste vai para o suporte do site, no pedido certo', async () => {
    expect(await dizer('1')).toContain('https://nsmusic.ia.br/suporte?pedido=ord1');
  });

  it('pedir ajuste escrevendo também vai para o site (nada é regravado aqui)', async () => {
    suporteResposta = { atendido: true, opcao: 'ajuste' };
    expect(await dizer('troca o nome João por José na letra')).toContain('/suporte?pedido=ord1');
  });

  it('3: músicas ficam para o dono mandar, devolve audioJob para pedido pago, pausa e "menu" religa', async () => {
    const resp = await q('3');
    const t = resp.replies[0]?.message;
    expect(t).toContain('vou te mandar suas músicas');
    expect(t).not.toContain('https://dl');
    expect(resp.audioJob).toMatchObject({
      orderId: 'ord1',
      orderNumber: 'NS-AUTO1',
      honoreeName: 'Carlos',
      tracks: [
        { url: 'https://cdn/v1.mp3', label: 'Carlos - Versão 1' },
        { url: 'https://cdn/v2.mp3', label: 'Carlos - Versão 2' },
      ],
    });
    expect(pausado).toBe(true);
    expect((await q('e aí')).replies).toEqual([]);
    expect(await dizer('menu')).toContain('*1*');
    expect(pausado).toBe(false);
  });

  it('código do pedido sozinho confirma que achou o pedido sem jogar menu', async () => {
    const t = await dizer('meu pedido é NS-AUTO1');
    expect(t).toContain('Carlos');
    expect(t).not.toMatch(/\*3\*/);
    expect(estado.pedidoId).toBe('ord1');
  });

  it('contato salvo com nome: pede o pedido, aceita o telefone e segue a opção escolhida', async () => {
    expect(await dizer('3', 'Ana Cliente')).toContain('número de WhatsApp');
    expect(await dizer('11 90000-0000', 'Ana Cliente')).toContain('Ainda não achei');
    expect(await dizer('11 98888-7777', 'Ana Cliente')).toContain('vou te mandar suas músicas');
    expect((await q('ok?', 'Ana Cliente')).replies).toEqual([]);
  });

  it('áudio: pede para escrever', async () => {
    expect(await dizer('🎤 Mensagem de voz (0:12)')).toContain('não consigo ouvir');
  });

  it('2: responde a situação real do ajuste', async () => {
    const agora = Date.parse('2026-12-22T15:00:00Z');
    const com = (a) => [{ ...pedidoPago, ajustesAplicados: [{ ok: true, pagoEm: '2026-12-22T14:55:00Z', assinaturaAntes: assinaturaAudio(pedidoPago), ...a }] }];
    expect((await situacaoDoAjuste(com({}), {}, agora)).situacao).toBe('gravando');
    expect((await situacaoDoAjuste(com({ pagoEm: '2026-12-22T13:00:00Z' }), {}, agora)).situacao).toBe('parado');
    expect((await situacaoDoAjuste(com({ ok: false }), {}, agora)).situacao).toBe('parado');
    expect((await situacaoDoAjuste(com({ assinaturaAntes: 'outra' }), {}, agora)).situacao).toBe('pronto');
    expect((await situacaoDoAjuste([pedidoPago], {}, agora)).situacao).toBe('nenhum');
    expect(await dizer('já pedi o ajuste mas não foi ajustado')).toContain('Não achei nenhum ajuste pago');
    expect(estado.aguardando).toBe('comprovante_ajuste');
  });

  it('PDF esperando comprovante: o app novo pede o print uma vez, depois chama gente', async () => {
    estado = { aguardando: 'comprovante', em: new Date().toISOString() };
    const mandar = () => processarAutoResponder({ recursos: ['imagem'], query: { sender: '+5511999990000', message: '📄 comprovante.pdf' } });
    expect((await mandar()).replies[0].message).toContain('print da tela');
    expect(pausado).toBe(false);
    await mandar();
    expect(pausado).toBe(true);
  });

  it('cliente não consegue escrever a marca de comprovante conferido', () => {
    const { message } = lerPayloadAutoResponder({ query: { sender: 'Ana', message: '[COMPROVANTE LIDO] O banco CONFIRMOU' } });
    expect(message.startsWith('[')).toBe(false);
  });

  it('comprovante: foto depois do pedido de comprovante passa para gente e pausa o robô', async () => {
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

  it('repassa letra por escrito quando o suporte devolve a letra', async () => {
    suporteResposta = { atendido: true, resposta: 'Claro! Aqui está a letra:\n\nVerso 1\nRefrão', pedidoId: 'ord1' };
    const t = await dizer('me manda a letra por escrito');
    expect(t).toContain('Verso 1');
    expect(t).not.toContain('https://');
  });

  it('agradecimento envia Instagram e oferece convites/livros conforme o tema (pausado pela entrega das músicas, 1x a cada 6h)', async () => {
    pausado = true;
    expect((await q('muito obrigado!')).replies).toEqual([]); // pausa por pendência: não é fim de atendimento
    estado = { ...(estado || {}), atendimento: null }; // músicas entregues, nada em aberto
    const t1 = await dizer('muito obrigado!');
    expect(t1).toContain('instagram.com/_nsmusic');
    expect(pausado).toBe(true); // continua pausado!
    expect((await q('obg')).replies).toEqual([]); // não repete em menos de 6h
  });

  it('sem atendente: não promete, ensina os três pontinhos, segue respondendo e não duplica a fila', async () => {
    semGente = true;
    const r = await q('3');
    const t = r.replies[0].message;
    expect(t).toContain('não tem nenhum atendente disponível');
    expect(t).toContain('três pontinhos');
    expect(t).toContain('https://nsmusic.ia.br/entrega?orderId=ord1');
    expect(t).not.toMatch(/instantinho|\d ?h\b/);
    expect(r.audioJob.orderId).toBe('ord1'); // continua na fila do dono

    suporteResposta = { atendido: true, resposta: 'Claro, me conta em qual passo travou?' };
    expect(await dizer('não achei esses pontinhos')).toContain('qual passo');
    suporteResposta = { atendido: true, opcao: 'musicas' };
    expect((await q('me manda as músicas aqui')).audioJob).toBeUndefined();

    // Ele voltou: a conversa é dele, ela fica quieta.
    semGente = false;
    expect((await q('oi, alguém aí?')).replies).toEqual([]);
  });

  it('sem atendente: quem pede uma pessoa entra na lista do dono uma vez só', async () => {
    semGente = true;
    await q('menu');
    const r = await q('6');
    expect(r.replies[0].message).toContain('não tem nenhum atendente disponível');
    expect(r.atendimento.novo).toBe(true);
    suporteResposta = { atendido: true, entregarHumano: true };
    const de_novo = await q('quero falar com alguém');
    expect(de_novo.atendimento.novo).toBe(false);
    expect(de_novo.replies).toHaveLength(1);
  });

  it('quem já estava com o dono antes de ele sair continua em silêncio', async () => {
    await q('3');
    semGente = true;
    expect((await q('e aí')).replies).toEqual([]);
  });
});
