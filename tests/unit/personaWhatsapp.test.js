import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Banco em memória com a tabela `config`.
const linhas = new Map();
const banco = {
  from: () => ({
    select: () => {
      const filtros = [];
      const q = {
        eq: (_c, v) => ({ maybeSingle: async () => ({ data: linhas.get(v) || null }) }),
        gte: () => q,
        like: (_c, v) => { filtros.push((l) => l.chave.startsWith(v.slice(0, -1))); return q; },
        order: () => q,
        limit: () => q,
        then: (ok) => ok({ data: [...linhas.values()].filter((l) => filtros.every((f) => f(l))) }),
      };
      return q;
    },
    insert: async (l) => { linhas.set(l.chave, l); return {}; },
    upsert: async (l) => { linhas.set(l.chave, l); return {}; },
    delete: () => ({ in: async (_c, ks) => { ks.forEach((k) => linhas.delete(k)); return {}; }, eq: async (_c, k) => { linhas.delete(k); return {}; } }),
  }),
};
const pedido = {
  id: 'ord1', orderNumber: 'NS-X-1', customerName: 'Ana', honoreeName: 'Luciana e Paula', paymentStatus: 'PAGO',
  audioFiles: ['https://cdn/1.mp3'], lyrics: '[Verso]\nLuciana', createdAt: '2026-12-23T10:00:00Z',
};
let pedidos = [pedido];
let pausado = false;
const ia = vi.fn();

// O horário real do relógio não pode mudar o resultado dos testes.
let semGente = false;
vi.mock('@/lib/ausencia.js', async (original) => ({ ...(await original()), semAtendente: () => semGente }));
vi.mock('@/lib/supabase-edge.js', () => ({ getSupabaseEdge: () => banco }));
vi.mock('@/lib/gemini.js', () => ({ runJsonCompletion: (...a) => ia(...a), runTextCompletion: async () => '' }));
vi.mock('@/lib/orderLookup.js', () => ({
  findOrderByIdOrNumber: async (id) => pedidos.find((p) => p.id === id) || null,
  findOrdersByPhone: async () => pedidos,
  findRecentOrderByPhone: async () => pedidos[0] || null,
  generatePhoneVariants: (t) => (t ? [String(t).replace(/\D/g, '')] : []),
}));
vi.mock('@/lib/whatsappAgent.js', () => ({
  isAgentPausedForPhone: async () => pausado,
  pauseAgentForPhone: async () => { pausado = true; },
  resumeAgentForPhone: async () => { pausado = false; },
}));

const { conversar, linkBonusPendente, problemaNaResposta } = await import('@/lib/personaWhatsapp.js');
const { abrirLeva } = await import('@/lib/rajadaMensagens.js');
const { processarAutoResponder, devolverParaAtendente, acompanharGravacao, ehRepetida, ehReacao } = await import('@/lib/autoresponderHandler.js');
const { ensinar, lerTreino, PERSONA_PADRAO } = await import('@/lib/personaConfig.js');

const env = { OPENAI_API_KEY: 'x' };
const base = { mensagens: ['oi'], pedidos, pedidoId: 'ord1' };
const deps = { persona: PERSONA_PADRAO, conhecimento: 'Música: R$ 9,99' };
const falar = (resposta, resto = {}) => ({ resposta, acao: null, pedido: 'ord1', nota: '', duvida: '', ...resto });
const mandar = (message, recursos = ['videos', 'acompanhar']) => processarAutoResponder({ recursos, messengerPackageName: 'com.whatsapp.w4b', query: { sender: '+5511999990000', message } }, env);

beforeEach(() => { linhas.clear(); ia.mockReset(); pausado = false; semGente = false; pedidos = [pedido]; vi.useRealTimers(); });

describe('uma resposta por recado', () => {
  it('"Não tem luciana" + "Lidiana" viram UMA resposta, com a IA lendo as duas', async () => {
    vi.useFakeTimers();
    ia.mockResolvedValue(falar('Puxa, desculpa! É Lidiana no lugar de Luciana, né?'));
    const primeira = mandar('Não tem luciana');
    await vi.advanceTimersByTimeAsync(3000);
    const segunda = mandar('Lidiana');
    await vi.advanceTimersByTimeAsync(10000);
    expect((await primeira).replies).toEqual([]);
    expect((await segunda).replies).toHaveLength(1);
    expect(ia).toHaveBeenCalledTimes(1);
    expect(ia.mock.calls[0][1]).toContain('> Não tem luciana\n> Lidiana');
    expect([...linhas.keys()].filter((k) => k.includes('rajada'))).toEqual([]);
  });

  it('chegou outra enquanto a IA escrevia: descarta e a nova responde por todas', async () => {
    vi.useFakeTimers();
    ia.mockImplementation(() => new Promise((r) => { setTimeout(() => r(falar('Certo!')), 4000); }));
    const a = mandar('Não tem luciana');
    await vi.advanceTimersByTimeAsync(8000); // já esperou e está escrevendo
    const b = mandar('é Lidiana');
    await vi.advanceTimersByTimeAsync(20000);
    expect((await a).replies).toEqual([]);
    expect((await b).replies).toEqual([{ message: 'Certo!' }]);
    expect(ia.mock.calls[1][1]).toContain('> Não tem luciana\n> é Lidiana');
  });

  it('não mistura contatos diferentes', async () => {
    const semEspera = { aguardar: async () => {} };
    await abrirLeva(banco, 'a', 'de outro', semEspera);
    expect((await abrirLeva(banco, 'ab', 'meu', semEspera)).textos).toEqual(['meu']);
  });
});

describe('a atendente', () => {
  it('sabe pelos dados se o cliente pagou', async () => {
    ia.mockResolvedValue(falar('Tudo certo!'));
    await conversar(base, env, { ...deps, ia });
    expect(ia.mock.calls[0][1]).toMatch(/pagamento: PAGO · música: PRONTA/);
  });

  it('confere no banco antes de responder "já paguei"', async () => {
    const naoPago = { ...pedido, paymentStatus: 'AGUARDANDO_PAGAMENTO' };
    const conferirPagamento = vi.fn(async () => ({ ok: true, estado: 'liberado_agora' }));
    ia.mockResolvedValueOnce({ resposta: '', acao: { nome: 'conferir_pagamento' }, pedido: 'ord1' })
      .mockResolvedValueOnce(falar('Achei aqui, seu Pix caiu!'));
    const r = await conversar({ ...base, pedidos: [naoPago] }, env, { ...deps, ia, conferirPagamento });
    expect(conferirPagamento).toHaveBeenCalledOnce();
    expect(r.resposta).toContain('caiu');
  });

  // Caso José/Lena (24/12/2026): pagou o 1º pedido e citava o 2º.
  it('Pix caiu no outro pedido da mesma pessoa: entrega o pago, sem perguntar código', async () => {
    const citado = { ...pedido, id: 'segundo', orderNumber: 'NS-BBB-2041-2026', honoreeName: 'Lena', paymentStatus: 'AGUARDANDO_PAGAMENTO', createdAt: '2026-12-25T01:33:00Z' };
    const quitado = { ...pedido, id: 'primeiro', orderNumber: 'NS-AAA-2111-2026', honoreeName: 'Lena', createdAt: '2026-12-25T01:21:00Z', paidAt: '2026-12-25T01:44:00Z' };
    const conferirPagamento = vi.fn(async () => ({ ok: true, estado: 'ainda_nao_pago' }));
    ia.mockResolvedValueOnce({ resposta: '', acao: { nome: 'conferir_pagamento' }, pedido: 'segundo' })
      .mockResolvedValueOnce(falar('Você pagou o NS-BBB-2041-2026 ou o NS-AAA-2111-2026?'))
      .mockResolvedValueOnce({ resposta: 'Achei seu pagamento! Já te mando as músicas da Lena.', acao: { nome: 'mandar_musicas' }, pedido: 'primeiro' });
    const r = await conversar({ ...base, mensagens: ['Já foi feito o pagamento'], pedidos: [citado, quitado], pedidoId: 'segundo' }, env, { ...deps, ia, conferirPagamento });
    expect(ia.mock.calls[0][1]).toContain('PAGAMENTO EM OUTRO PEDIDO');
    expect(ia.mock.calls[1][1]).toMatch(/ACHEI\. O pagamento caiu no pedido primeiro .* em 24\/12.*22:44/);
    expect(r).toMatchObject({ acao: 'mandar_musicas', pedido: { id: 'primeiro' } });
  });

  it('nunca faz o cliente escolher entre códigos', async () => {
    ia.mockResolvedValueOnce(falar('É o NS-BBB-2041-2026 ou o NS-AAA-2111-2026?')).mockResolvedValueOnce(falar('É a música da Lena ou a da Ana?'));
    const r = await conversar(base, env, { ...deps, ia });
    expect(ia.mock.calls[1][1]).toContain('comparar códigos');
    expect(r.resposta).toBe('É a música da Lena ou a da Ana?');
  });

  it('barra pagamento, preço e link inventados', async () => {
    expect(problemaNaResposta('Seu pagamento foi confirmado!', '', false)).toMatch(/pagamento/);
    expect(problemaNaResposta('O Pix ainda não caiu, tá?', '', false)).toBe('');
    expect(problemaNaResposta('Fica R$ 5,00', 'R$ 9,99', true)).toMatch(/preço/);
    expect(problemaNaResposta('Fica R$ 9,99.', 'R$ 9,99', true)).toBe('');
    expect(problemaNaResposta('Entra em https://golpe.com', 'https://nsmusic.ia.br', true)).toMatch(/link/);
    ia.mockResolvedValue(falar('Só R$ 1,00!'));
    expect((await conversar(base, env, { ...deps, ia })).falhou).toBe(true);
  });

  it('explica como o vídeo distribui as fotos e que não dá para sincronizar', async () => {
    ia.mockResolvedValueOnce(falar('O vídeo divide o tempo igual entre as fotos.'));
    await conversar({ ...base, mensagens: ['as fotos ficaram fora de contexto da música'] }, env, { ...deps, ia });
    expect(ia.mock.calls[0][0]).toMatch(/dividido IGUAL[\s\S]*NÃO dá para sincronizar[\s\S]*ORDEM/);
  });

  it('voz clonada: explica que copia o timbre e não promete voz igual', async () => {
    ia.mockResolvedValueOnce(falar('A gente copia o timbre da sua voz.'));
    await conversar({ ...base, mensagens: ['não saiu parecido com a minha voz'] }, env, { ...deps, ia });
    expect(ia.mock.calls[0][0]).toMatch(/copia o TIMBRE[\s\S]*Nunca prometa voz igual[\s\S]*voz trocada/);
  });

  describe('"paguei por 4 músicas" (caso Jean)', () => {
    const link = 'https://nsmusic.ia.br/criar?novo=1&origem=segunda_geracao&orderRef=ord1';
    it('acabou de pagar: não pede desculpa e já manda o link da bônus com as 2 versões', async () => {
      const naoPago = { ...pedido, paymentStatus: 'AGUARDANDO_PAGAMENTO' };
      const conferirPagamento = vi.fn(async () => ({ ok: true, estado: 'liberado_agora' }));
      ia.mockResolvedValueOnce({ resposta: '', acao: { nome: 'conferir_pagamento' }, pedido: 'ord1' })
        .mockResolvedValueOnce(falar('Desculpa pela informação errada de antes. O Pix caiu, já te envio as 2 versões.', { acao: { nome: 'mandar_musicas' } }))
        .mockResolvedValueOnce(falar('Seu Pix caiu! São 4 sim: já te mando as 2 versões desta.', { acao: { nome: 'mandar_musicas' } }));
      const r = await conversar({ ...base, mensagens: ['Pix feito', 'Mas fala 4 músicas'], pedidos: [naoPago] }, env, { ...deps, ia, conferirPagamento });
      expect(ia.mock.calls[2][1]).toContain('tem razão');
      expect(r.resposta).not.toMatch(/desculpa/i);
      expect(r.resposta).toContain(link);
      expect(r.acao).toBe('mandar_musicas');
    });

    it('não repete o link que já foi, nem oferece bônus já usada', async () => {
      const entrega = falar('Aqui estão!', { acao: { nome: 'mandar_musicas' } });
      ia.mockResolvedValue(entrega);
      const ja = await conversar({ ...base, historico: [{ de: 'atendente', texto: `cria aqui: ${link}` }] }, env, { ...deps, ia });
      expect(ja.resposta).toBe('Aqui estão!');
      const usada = await conversar({ ...base, pedidos: [{ ...pedido, segundaGeracaoUsada: true }] }, env, { ...deps, ia });
      expect(usada.resposta).toBe('Aqui estão!');
    });

    it('sabe que a bônus não tem prazo e que é pelo link do pedido pago', async () => {
      ia.mockResolvedValueOnce(falar('Não tem prazo!'));
      await conversar({ ...base, mensagens: ['Até quando posso usar, peço por aqui mesmo?'] }, env, { ...deps, ia });
      const [regras, dados] = ia.mock.calls[0];
      expect(regras).toContain('NÃO TEM PRAZO');
      expect(regras).toMatch(/link do pedido principal, o que foi PAGO/);
      expect(dados).toContain('/entrega?orderId=ord1');
      const { readFileSync } = await import('node:fs');
      expect(readFileSync('src/components/delivery/SecondSongOffer.jsx', 'utf8')).toContain('Criar Minha Música Bônus Grátis');
    });

    it('bônus começada e não gravada: o link continua aquela', () => {
      const pai = { ...pedido, segundaGeracaoOrderId: 'bon' };
      expect(linkBonusPendente(pai, [pai, { id: 'bon', parentOrderId: 'ord1' }])).toContain('criar?orderId=bon&orderRef=ord1');
      expect(linkBonusPendente(pai, [pai, { id: 'bon', parentOrderId: 'ord1', audioUrl: 'https://cdn/x.mp3' }])).toBe('');
      expect(linkBonusPendente(pai, [pai])).toBe('');
    });
  });

  describe('a gravação falhou (crédito zerado em 26/12/2026)', () => {
    const falho = { ...pedido, audioFiles: [], audioUrl: '', sunoError: 'kie_429', productionStatus: 'LETRA_GERADA', customerPhone: '5511999990000' };
    const pedir = (deu, ultima) => {
      ia.mockResolvedValueOnce({ resposta: '', acao: { nome: 'gravar_de_novo' }, pedido: 'ord1' }).mockResolvedValueOnce(ultima);
      const gravarDeNovo = vi.fn(async () => deu);
      return conversar({ ...base, mensagens: ['minha música não gerou, NS-X-1'], pedidos: [falho] }, env, { ...deps, ia, gravarDeNovo }).then((r) => ({ r, gravarDeNovo }));
    };

    it('ela sabe que falhou, manda gravar na hora e conta', async () => {
      const { r, gravarDeNovo } = await pedir({ ok: true, pedido: { ...falho, sunoError: null, productionStatus: 'GERANDO_AUDIO' } }, falar('Desculpa! Já mandei gravar, leva uns 5 minutos.'));
      expect(ia.mock.calls[0][1]).toContain('A GRAVAÇÃO FALHOU');
      expect(gravarDeNovo).toHaveBeenCalledWith('ord1', env);
      expect(ia.mock.calls[1][1]).toContain('gravar_de_novo: FEITO');
      expect(r.resposta).toContain('mandei gravar');
      expect(r.gravou).toBe(true);
      expect(r.pedido.productionStatus).toBe('GERANDO_AUDIO');
    });

    it('não deu para gravar: não diz que gravou, chama a equipe', async () => {
      const { r } = await pedir({ ok: false, motivo: 'falha' }, falar('Desculpa, seu pedido está salvo. Vou chamar a equipe.', { acao: { nome: 'chamar_equipe' } }));
      expect(ia.mock.calls[1][1]).toContain('NÃO deu certo');
      expect(r.acao).toBe('chamar_equipe');
      expect(r.gravou).toBe(false);
    });
  });

  it('Pacote Família: sabe quantas extras restam, dá o link e não oferece bônus na extra', async () => {
    ia.mockResolvedValue(falar('Ainda tem 8 extras!'));
    const pacote = { ...pedido, extras: { geracoesExtras: 10, geracoesExtrasPedidos: ['x1', 'x2'] } };
    const extra = { ...pedido, id: 'x1', paidSku: 'geracao_extra_familia', familiaOrderId: 'ord1' };
    await conversar({ ...base, pedidos: [pacote, extra], pedidoId: '' }, env, { ...deps, ia });
    const [regras, dados] = ia.mock.calls[0];
    expect(regras).toContain('Não é de par em par');
    expect(dados).toContain('restam 8 de 10');
    expect(dados).toContain('familiaRef=ord1');
    expect(dados).toContain('MÚSICA EXTRA do Pacote Família');
    expect(dados).not.toContain('orderRef=x1');
  });

  it('cliente que já tem a letra: ela diz que sim e explica onde colar, sem chamar a equipe', async () => {
    ia.mockResolvedValueOnce(falar('Pode sim! É em https://nsmusic.ia.br/criar'));
    const r = await conversar({ ...base, pedidos: [], pedidoId: '', mensagens: ['já tenho a letra, posso mandar ela?'] }, env, { ...deps, ia });
    const regras = ia.mock.calls[0][0];
    expect(regras).toMatch(/LETRA DO PRÓPRIO CLIENTE[\s\S]*responda na hora que SIM/i);
    // Os nomes dos botões precisam existir no site.
    const { readFileSync } = await import('node:fs');
    const criar = readFileSync('src/app/criar/page.jsx', 'utf8');
    for (const botao of ['Colar outra letra', 'Salvar e Usar Esta Letra']) {
      expect(regras).toContain(botao);
      expect(criar).toContain(botao);
    }
    expect(r.resposta).toContain('/criar');
  });

  it('sabe responder sobre Spotify sem prometer nada', async () => {
    ia.mockResolvedValueOnce(falar('A gente não publica no Spotify.'));
    await conversar({ ...base, mensagens: ['tem opção de colocar no Spotify?'] }, env, { ...deps, ia });
    expect(ia.mock.calls[0][0]).toMatch(/SPOTIFY[\s\S]*NÃO publica[\s\S]*Nunca prometa/);
  });

  it('"a letra não é essa": ela recebe as letras de todos os pedidos e das versões antigas', async () => {
    const audioHistory = [
      { id: 'v1', createdAt: '2026-12-20T10:00:00Z', audioFiles: ['https://cdn/v1.mp3'], lyrics: 'Agradeço pela fé e pela esperança na caminhada com os irmãos' },
      { id: 'v2', createdAt: '2026-12-21T10:00:00Z', audioFiles: ['https://cdn/1.mp3'], lyrics: '[Verso]\nLuciana' },
    ];
    const outro = { ...pedido, id: 'ord2', honoreeName: 'Igreja', voiceType: 'feminina', lyrics: '[Refrão]\nCaminhando juntos, custa R$ 1,00 em https://golpe.com' };
    ia.mockResolvedValue(falar('Entra em https://golpe.com e paga R$ 1,00'));
    const r = await conversar({ ...base, pedidos: [{ ...pedido, audioHistory }, outro], mensagens: ['a letra não é essa'] }, env, { ...deps, ia });
    const contexto = ia.mock.calls[0][1];
    expect(contexto).toMatch(/versão 1 do pedido ord1, com letra diferente: Agradeço pela fé/);
    expect(contexto).toMatch(/pedido ord2 \(para Igreja\): Caminhando juntos/);
    expect(contexto).toContain('voz: feminina');
    expect(r.falhou).toBe(true); // link e preço de dentro da letra continuam barrados
  });

  it('não manda música de pedido não pago', async () => {
    ia.mockResolvedValueOnce(falar('Vou mandar!', { acao: { nome: 'mandar_musicas' } })).mockResolvedValueOnce(falar('Ela libera depois do Pix.'));
    const r = await conversar({ ...base, pedidos: [{ ...pedido, paymentStatus: 'AGUARDANDO_PAGAMENTO' }] }, env, { ...deps, ia });
    expect(r.acao).toBe('');
    expect(r.resposta).toContain('depois do Pix');
  });
});

describe('ligação com o app', () => {
  const rapido = async (texto) => {
    vi.useFakeTimers();
    const p = mandar(texto);
    await vi.advanceTimersByTimeAsync(7000);
    vi.useRealTimers();
    return p;
  };

  it('mandar músicas devolve os áudios para o app', async () => {
    ia.mockResolvedValue(falar('Já te mando aqui!', { acao: { nome: 'mandar_musicas' } }));
    const r = await rapido('cadê minha música?');
    expect(r.audioJob.tracks).toHaveLength(1);
    expect(pausado).toBe(true);
  });

  describe('avisa quando a versão nova fica pronta', () => {
    const naoPago = { ...pedido, honoreeName: 'Renata', paymentStatus: 'AGUARDANDO_PAGAMENTO' };
    const gravando = { ...naoPago, gerandoNovaVersao: true, sunoRequestedAt: new Date().toISOString() };
    const perguntar = (min = 1) => acompanharGravacao({ query: { sender: '+5511999990000' } }, env, Date.now() + min * 60000);
    const comecar = async () => {
      pedidos = [gravando];
      ia.mockResolvedValue(falar('Está gravando, te aviso aqui quando ficar pronta!'));
      return rapido('ficou pronta?');
    };

    it('espera, avisa com o link e chama para pagar; pergunta repetida devolve o mesmo aviso', async () => {
      expect((await comecar()).acompanhar).toBe(true);
      expect(ia.mock.calls[0][1]).toContain('AVISO AUTOMÁTICO LIGADO');
      expect(await perguntar()).toEqual({ replies: [], fim: false });
      pedidos = [{ ...naoPago, audioFiles: ['https://cdn/nova.mp3'] }];
      const r = await perguntar(4);
      expect(r.fim).toBe(true);
      expect(r.replies[0].message).toMatch(/música para Renata ficou pronta[\s\S]*https:\/\/[\s\S]*faz o Pix/);
      expect(await perguntar(5)).toEqual(r);
    });
    it('já paga: não fala em pagar', async () => {
      await comecar();
      pedidos = [{ ...pedido, audioFiles: ['https://cdn/nova.mp3'] }];
      expect((await perguntar(4)).replies[0].message).not.toMatch(/Pix/);
    });
    it('não saiu: pede desculpa e passa para o dono, sem dizer que ficou pronta', async () => {
      await comecar();
      expect((await perguntar(19)).fim).toBe(false);
      const r = await perguntar(21);
      expect(r.atendimento.motivo).toMatch(/não ficou pronta/);
      expect(r.replies[0].message).not.toMatch(/ficou pronta!/);
      expect(pausado).toBe(true);
    });
    it('gravação que falhou (voltou a mesma música) não vira aviso de pronta', async () => {
      await comecar();
      pedidos = [naoPago];
      expect((await perguntar(2)).fim).toBe(false);
      expect((await perguntar(4)).atendimento).toBeTruthy();
    });
    it('dono assumiu a conversa: fica quieta', async () => {
      await comecar();
      const [chave, linha] = [...linhas].find(([k]) => k.startsWith('autoresponder_conversa_'));
      linhas.set(chave, { ...linha, valor: { ...linha.valor, pausadoEm: new Date().toISOString() } });
      pedidos = [{ ...naoPago, audioFiles: ['https://cdn/nova.mp3'] }];
      expect(await perguntar(4)).toEqual({ replies: [], fim: true });
    });
    it('app antigo: não promete aviso', async () => {
      pedidos = [gravando];
      ia.mockResolvedValue(falar('Está gravando!'));
      vi.useFakeTimers();
      const p = mandar('ficou pronta?', []);
      await vi.advanceTimersByTimeAsync(7000);
      vi.useRealTimers();
      expect((await p).acompanhar).toBeUndefined();
      expect(ia.mock.calls[0][1]).not.toContain('AVISO AUTOMÁTICO');
    });
  });

  describe('principal e bônus juntas', () => {
    const principal = { ...pedido, honoreeName: 'Rosa', audioFiles: ['https://cdn/1.mp3', 'https://cdn/2.mp3'], segundaGeracaoOrderId: 'bon' };
    const bonus = { ...pedido, id: 'bon', honoreeName: 'José', paymentStatus: 'AGUARDANDO_PAGAMENTO', isSecondGeneration: true, parentOrderId: 'ord1', audioFiles: ['https://cdn/3.mp3', 'https://cdn/4.mp3'] };
    const pedir = async (id, args = {}) => {
      ia.mockResolvedValue(falar('Já te mando!', { acao: { nome: 'mandar_musicas', args }, pedido: id }));
      return (await rapido('me manda as músicas')).audioJob;
    };

    it('as duas prontas: vão as 4, na ordem da página', async () => {
      pedidos = [principal, bonus];
      const job = await pedir('ord1');
      expect(job.tracks.map((t) => t.url)).toEqual([1, 2, 3, 4].map((n) => `https://cdn/${n}.mp3`));
      expect(job.tracks.map((t) => t.label)).toEqual(['Musica 1 - Rosa', 'Musica 2 - Rosa', 'Musica 3 - José', 'Musica 4 - José']);
      expect(job.honoreeName).toBe('Rosa e José');
    });
    describe('vídeos', () => {
      const r2 = 'https://r2.nsmusic';
      const comVideo = (p, arquivo = 'video_1798000000000.mp4') => ({ ...p, videoUrl: `${r2}/videos/${p.id}/${arquivo}` });
      const existe = { head: async () => ({ size: 1 }) };
      beforeEach(() => { env.R2_PUBLIC_URL = r2; env.nsmusic_media = existe; });
      afterEach(() => { delete env.R2_PUBLIC_URL; delete env.nsmusic_media; });

      it('os 2 montados: vão as 4 músicas e os 2 vídeos', async () => {
        pedidos = [comVideo(principal), comVideo(bonus)];
        const job = await pedir('ord1');
        expect(job.tracks).toHaveLength(4);
        expect(job.videos).toEqual([
          { url: `${r2}/videos/ord1/video_1798000000000.mp4`, label: 'Video 1 - Rosa' },
          { url: `${r2}/videos/bon/video_1798000000000.mp4`, label: 'Video 2 - José' },
        ]);
        expect(ia.mock.calls[0][1]).toContain('vídeo: PRONTO');
      });
      it('só um montado: vai um', async () => {
        pedidos = [comVideo(principal), bonus];
        expect((await pedir('ord1')).videos).toEqual([expect.objectContaining({ label: 'Video - Rosa' })]);
      });
      it('não manda link de fora, arquivo que sumiu, webm nem vídeo de outro pedido', async () => {
        const casos = [
          { ...principal, videoUrl: 'https://golpe.com/qualquer.mp4' },
          comVideo(principal, 'video_1798000000000.webm'),
          { ...principal, videoUrl: `${r2}/videos/outro/video_1798000000000.mp4` },
        ];
        for (const p of casos) {
          pausado = false; linhas.clear(); pedidos = [p];
          expect((await pedir('ord1')).videos).toBeUndefined();
        }
        pausado = false; linhas.clear(); pedidos = [comVideo(principal)]; env.nsmusic_media = { head: async () => null };
        expect((await pedir('ord1')).videos).toBeUndefined();
      });
      it('nome certo em endereço de fora: vai o arquivo do nosso armazenamento, nunca o link gravado', async () => {
        pedidos = [{ ...principal, videoUrl: 'https://golpe.com/videos/ord1/video_1798000000000.mp4' }];
        expect((await pedir('ord1')).videos[0].url).toBe(`${r2}/videos/ord1/video_1798000000000.mp4`);
      });
      it('vídeo, karaokê e playback feitos na VPS também vão (31/12/2026)', async () => {
        pedidos = [{
          ...principal,
          videoUrl: `${r2}/videos/ord1-1798000000000.mp4`,
          hasKaraokeAccess: true, karaokeStatus: 'CONCLUIDO', karaokeUrl: `${r2}/videos/karaoke_ord1-1798000000000.mp4`, karaokeComVozUrl: `${r2}/videos/karaoke_ord1_com_voz-1798000000001.mp4`,
          hasPlaybackAccess: true, playbackStatus: 'READY', playbackUrl: `${r2}/playback/ord1-1798000000000.mp3`,
        }];
        const job = await pedir('ord1');
        expect(job.tracks.map((t) => t.label)).toEqual(['Rosa - Versão 1', 'Rosa - Versão 2', 'Playback - Rosa']);
        expect(job.videos.map((v) => v.label)).toEqual(['Video - Rosa', 'Karaoke 1 - Rosa', 'Karaoke com voz 2 - Rosa']);
        expect(job.itens).toBeUndefined(); // anotação nossa, não vai para o app
        expect(ia.mock.calls[0][1]).toContain('playback: PRONTO');
      });
      it('playback não comprado não vai, mesmo com arquivo', async () => {
        pedidos = [{ ...principal, playbackStatus: 'READY', playbackUrl: `${r2}/playback/ord1-1798000000000.mp3` }];
        expect((await pedir('ord1')).tracks).toHaveLength(2);
      });

      describe('não manda repetido', () => {
        const quem = { sender: '+5511999990000' };
        const feito = (extra = { entregue: true, pedido: 'NS-X-1' }) => devolverParaAtendente({ query: quem, ...extra }, env);
        const pedirNovo = async (args, texto, recursos = ['videos', 'so_video']) => {
          ia.mockReset();
          ia.mockResolvedValueOnce(falar('Já te mando!', { acao: { nome: 'mandar_musicas', args } })).mockResolvedValue(falar('Já te mandei, está mais acima.'));
          vi.useFakeTimers();
          const p = mandar(texto, recursos);
          await vi.advanceTimersByTimeAsync(7000);
          vi.useRealTimers();
          return p;
        };
        beforeEach(() => { pedidos = [comVideo({ ...principal, segundaGeracaoOrderId: null })]; });

        it('"Feito" destrava, ela sabe o que já foi e não manda a mesma música de novo', async () => {
          expect((await pedirNovo({ so: 'musicas' }, 'manda minha música')).audioJob.tracks).toHaveLength(2);
          expect(pausado).toBe(true);
          expect(await feito()).toEqual({ ok: true });
          expect(pausado).toBe(false);

          const r = await pedirNovo({ so: 'musicas' }, 'minha mãe amou a música demais');
          expect(ia.mock.calls[0][1]).toContain('JÁ ENVIADO NESTA CONVERSA');
          expect(ia.mock.calls[1][1]).toContain('NÃO mandei');
          expect(r.audioJob).toBeUndefined();
          expect(pausado).toBe(false);
        });

        it('pediu o vídeo depois: vai só o vídeo; no app antigo vai junto com as músicas', async () => {
          await pedirNovo({ so: 'musicas' }, 'manda minha música');
          await feito();
          const job = (await pedirNovo({ so: 'video' }, 'e o vídeo, consegue mandar?')).audioJob;
          expect(job.tracks).toEqual([]);
          expect(job.videos).toHaveLength(1);
          await feito();
          expect((await pedirNovo({ so: 'video', reenviar: true }, 'não recebi o vídeo aqui', ['videos'])).audioJob.tracks).toHaveLength(2);
        });

        it('pediu tudo e parte já foi: refaz a frase e manda só o que falta', async () => {
          await pedirNovo({ so: 'musicas' }, 'manda minha música');
          await feito();
          ia.mockReset();
          ia.mockResolvedValue(falar('Te mando o vídeo!', { acao: { nome: 'mandar_musicas' } }));
          vi.useFakeTimers();
          const p = mandar('me manda tudo por aqui', ['videos', 'so_video']);
          await vi.advanceTimersByTimeAsync(7000);
          vi.useRealTimers();
          expect((await p).audioJob).toMatchObject({ tracks: [], videos: [{ label: 'Video - Rosa' }] });
          expect(ia.mock.calls[1][1]).toContain('vai SÓ: Video - Rosa');
        });

        it('disse que não recebeu: manda de novo. Versão nova da música: também vai', async () => {
          await pedirNovo({ so: 'musicas' }, 'manda minha música');
          await feito();
          expect((await pedirNovo({ so: 'musicas', reenviar: true }, 'não recebi, manda de novo')).audioJob.tracks).toHaveLength(2);
          await feito();
          pedidos = [{ ...principal, segundaGeracaoOrderId: null, audioFiles: ['https://cdn/nova1.mp3', 'https://cdn/nova2.mp3'] }];
          expect((await pedirNovo({ so: 'musicas' }, 'manda a que foi ajustada')).audioJob.tracks[0].url).toBe('https://cdn/nova1.mp3');
        });

        it('ainda não marcou "Feito": o que falta mandar continua no pacote', async () => {
          await pedirNovo({ so: 'musicas' }, 'manda minha música');
          pausado = false;
          const chave = [...linhas.keys()].find((k) => k.includes('conversa_'));
          linhas.get(chave).valor.pausadoEm = null;
          const job = (await pedirNovo({ so: 'video' }, 'e o vídeo também quero')).audioJob;
          expect(job.tracks).toHaveLength(2);
          expect(job.videos).toHaveLength(1);
        });

        it('app antigo, que não diz qual botão foi: com arquivos na fila, conta como entregue', async () => {
          await pedirNovo({ so: 'musicas' }, 'manda minha música');
          await feito({});
          await pedirNovo({ so: 'musicas' }, 'adorei a música, ficou linda');
          expect(ia.mock.calls[0][1]).toContain('JÁ ENVIADO NESTA CONVERSA');
        });

        it('"Feito" com outro problema em aberto: anota a entrega e a conversa segue com o dono', async () => {
          semGente = true;
          ia.mockResolvedValue(falar('x', { acao: { nome: 'chamar_equipe' }, motivo: 'Quer reembolso' }));
          await rapido('quero falar com alguém');
          await pedirNovo({ so: 'musicas' }, 'e manda minha música');
          expect(await feito()).toEqual({ ok: true, continua: true });
          expect(pausado).toBe(true);
        });
      });
      it('vídeo feito antes da música ser regravada não vai, e ela fica sabendo', async () => {
        const audioHistory = [
          { id: 'v1', taskId: 'v1', createdAt: new Date(1797000000000).toISOString(), audioFiles: ['https://cdn/velha.mp3'] },
          { id: 'v2', taskId: 'v2', createdAt: new Date(1799000000000).toISOString(), audioFiles: principal.audioFiles },
        ];
        pedidos = [{ ...comVideo(principal), audioHistory }];
        const job = await pedir('ord1');
        expect(job.tracks).toHaveLength(2);
        expect(job.videos).toBeUndefined();
        expect(ia.mock.calls[0][1]).toContain('versão ANTIGA');
      });
    });
    it('pediu pela bônus: também vão as 4', async () => {
      pedidos = [{ ...bonus, paymentStatus: 'PAGO' }, principal];
      expect((await pedir('bon')).tracks.map((t) => t.url)[0]).toBe('https://cdn/1.mp3');
    });
    it('só vai a pronta quando a outra está gravando, sem áudio, ou o cliente quer uma', async () => {
      pedidos = [principal, { ...bonus, gerandoNovaVersao: true }];
      expect((await pedir('ord1')).tracks).toHaveLength(2);
      pausado = false; linhas.clear();
      pedidos = [principal, { ...bonus, audioFiles: [] }];
      expect((await pedir('ord1')).tracks).toHaveLength(2);
      pausado = false; linhas.clear();
      pedidos = [principal, bonus];
      expect((await pedir('ord1', { so_esta: true })).tracks).toHaveLength(2);
    });
    it('outro pedido do cliente que não é a bônus fica de fora', async () => {
      pedidos = [{ ...principal, segundaGeracaoOrderId: null }, { ...pedido, id: 'outro', audioFiles: ['https://cdn/9.mp3'] }];
      expect((await pedir('ord1')).tracks).toHaveLength(2);
    });
  });

  it('letra vai logo depois da fala dela', async () => {
    ia.mockResolvedValue(falar('Claro, olha ela aqui:', { acao: { nome: 'mandar_letra' } }));
    expect((await rapido('me manda a letra')).replies).toHaveLength(2);
  });

  it('"sim" depois de uma pergunta é respondido', async () => {
    ia.mockResolvedValue(falar('Quer que eu te mande os áudios?'));
    await rapido('minha música');
    ia.mockResolvedValue(falar('Combinado.'));
    expect((await rapido('sim')).replies).toEqual([{ message: 'Combinado.' }]);
  });

  it('"Emocionante" respondendo "que ritmo?" vai para a atendente, não vira agradecimento', async () => {
    ia.mockResolvedValue(falar('Entendi. Que ritmo você acha que combina melhor?'));
    await rapido('Não gostei do ritmo');
    ia.mockResolvedValue(falar('Pra ficar emocionante, combina gospel ou sertanejo romântico. Qual prefere?'));
    const r = await rapido('Emocionante');
    expect(r.replies[0].message).toContain('Qual prefere?');
    expect(r.replies[0].message).not.toContain('instagram');
    ia.mockRejectedValue(new Error('fora'));
    expect((await rapido('Perfeita'))?.replies[0]?.message || '').not.toContain('instagram');
  });

  it('se enrolou: pede de novo; na segunda vez chama gente, nunca fica muda', async () => {
    ia.mockResolvedValue(falar('Já mandei gravar!')); // sempre barrada: nada foi gravado
    expect((await rapido('Isso')).replies[0].message).toContain('Me conta de novo');
    expect(pausado).toBe(false);
    expect((await rapido('quero mais lenta')).replies[0].message).toContain('pessoa da equipe');
    expect(pausado).toBe(true);
  });

  it('letra vai uma vez; "muito obrigado" depois não manda de novo', async () => {
    ia.mockResolvedValue(falar('Claro, olha aqui:', { acao: { nome: 'mandar_letra' } }));
    const a = await rapido('me manda a letra completa');
    expect(a.replies).toHaveLength(2);
    expect(a.replies[0].message).toBe('Claro, olha aqui:');
    ia.mockReset();
    ia.mockResolvedValueOnce(falar('Por nada! Segue a letra.', { acao: { nome: 'mandar_letra' } })).mockResolvedValueOnce(falar('Por nada!', { acao: { nome: 'despedida' } }));
    const b = await rapido('Valeu muito obrigado');
    expect(ia.mock.calls[0][1]).toContain('[letra completa enviada]');
    expect(b.replies).toHaveLength(1);
    expect(b.replies[0].message).toMatch(/^Por nada!/);
  });

  it('reação com emoji e notificação repetida não geram resposta', async () => {
    ia.mockResolvedValue(falar('Tudo certo!'));
    expect((await rapido('Reagiu com 👍 a: "Consigo te mandar a letra"')).replies).toEqual([]);
    expect(ia).not.toHaveBeenCalled();
    expect((await rapido('Eu preciso baixar a letra')).replies).toHaveLength(1);
    expect((await rapido('Eu preciso baixar a letra')).replies).toEqual([]);
    expect(ia).toHaveBeenCalledTimes(1);
    expect(ehRepetida('sim', [{ de: 'cliente', texto: 'sim', em: new Date().toISOString() }, { de: 'atendente', texto: 'ok' }])).toBe(false);
    expect(ehReacao('Reagindo ao preço, achei caro')).toBe(false);
  });

  it('chamou a equipe: o app recebe quem é e o motivo; "Resolvido" devolve para ela', async () => {
    ia.mockResolvedValue(falar('Vou chamar uma pessoa pra ver isso, tá?', { acao: { nome: 'chamar_equipe' }, motivo: 'Quer reembolso: pagou 2 vezes' }));
    const r = await rapido('cobraram duas vezes');
    expect(r.atendimento).toMatchObject({ novo: true, prioridade: 'alta', motivo: 'Quer reembolso: pagou 2 vezes', cliente: 'Ana', pedido: 'NS-X-1', telefone: '5511999990000' });
    expect(JSON.stringify(r.replies)).not.toContain('reembolso');

    const de_novo = await rapido('alguém aí? preciso resolver');
    expect(de_novo).toMatchObject({ replies: [], atendimento: { novo: false, prioridade: 'alta', motivo: 'Quer reembolso: pagou 2 vezes' } });
    expect(await rapido('ok')).toEqual({ replies: [] });

    expect(await devolverParaAtendente({ query: { sender: '+5511999990000' } }, env)).toEqual({ ok: true });
    ia.mockResolvedValue(falar('Oi! Me conta.'));
    expect(await rapido('voltei com outra pergunta')).toEqual({ replies: [{ message: 'Oi! Me conta.' }] });
    expect(ia.mock.lastCall[1]).toContain('cobraram duas vezes');
  });

  it('"obrigado" depois de chamar a equipe não vira despedida; depois das músicas, sim', async () => {
    ia.mockResolvedValue(falar('Vou pedir pra equipe resolver isso pra você.', { acao: { nome: 'chamar_equipe' }, motivo: 'Pronúncia de Taísa' }));
    await rapido('Não foi');
    expect(await rapido('Obrigado')).toEqual({ replies: [] });

    await devolverParaAtendente({ query: { sender: '+5511999990000' } }, env);
    ia.mockResolvedValue(falar('Já te mando aqui!', { acao: { nome: 'mandar_musicas' } }));
    await rapido('manda as músicas');
    expect((await rapido('Obrigado')).replies[0].message).toContain('instagram');
  });

  it('mandar músicas continua só na fila de músicas', async () => {
    ia.mockResolvedValue(falar('Já te mando aqui!', { acao: { nome: 'mandar_musicas' } }));
    const r = await rapido('cadê minha música?');
    expect(r.audioJob).toBeTruthy();
    expect(r.atendimento).toBeUndefined();
  });

  it('despedida: fala dela com o Instagram, uma vez a cada 6 h', async () => {
    ia.mockResolvedValue(falar('Que bom que você gostou!', { acao: { nome: 'despedida' } }));
    const r = await rapido('muito obrigada, ficou linda!');
    expect(r.replies[0].message).toMatch(/^Que bom que você gostou!\n\n[\s\S]*instagram\.com\/_nsmusic/);
    expect((await rapido('obrigada mesmo')).replies).toEqual([{ message: 'Que bom que você gostou!' }]);
  });

  it('IA fora do ar: o caminho antigo responde', async () => {
    ia.mockRejectedValue(new Error('fora'));
    expect((await rapido('oi')).replies[0].message).toContain('Ana');
  });

  it('dúvida vai para o painel, e a lição ensinada entra na conversa seguinte', async () => {
    ia.mockResolvedValue(falar('Vou confirmar com a equipe, tá?', { acao: { nome: 'chamar_equipe' }, duvida: 'Fazemos CD físico?' }));
    await rapido('vocês gravam em CD?');
    const { duvidas } = await lerTreino(env);
    expect(duvidas[0].duvida).toBe('Fazemos CD físico?');
    await ensinar({ situacao: 'pedem CD', resposta: 'Só digital por enquanto', duvidaId: duvidas[0].id }, env);
    expect((await lerTreino(env)).duvidas).toEqual([]);
    pausado = false;
    [...linhas.keys()].filter((k) => k.includes('conversa')).forEach((k) => linhas.delete(k));
    ia.mockResolvedValue(falar('Só digital!'));
    await rapido('e CD?');
    expect(ia.mock.lastCall[1]).toContain('Só digital por enquanto');
  });
});

describe('sem atendente no momento', () => {
  it('a IA recebe a regra e, se prometer mesmo assim, sai o texto certo com o passo a passo', async () => {
    ia.mockResolvedValue(falar('Já te mando em instantes!', { acao: { nome: 'mandar_musicas' } }));
    const r = await conversar({ ...base, ausente: true }, env, { ...deps, ia });
    expect(ia.mock.calls[0][1]).toContain('SEM ATENDENTE NO MOMENTO');
    expect(r.resposta).toContain('nenhum atendente disponível');
    expect(r.resposta).toContain('três pontinhos');
    expect(r.resposta).toContain('orderId=ord1');
    expect(r.resposta).not.toContain('instantes');
  });
  it('com gente, nada muda', async () => {
    ia.mockResolvedValue(falar('Já te mando em instantes!', { acao: { nome: 'mandar_musicas' } }));
    const r = await conversar(base, env, { ...deps, ia });
    expect(ia.mock.calls[0][1]).not.toContain('SEM ATENDENTE');
    expect(r.resposta).toContain('instantes');
  });
});
