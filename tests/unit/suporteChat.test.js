import { describe, it, expect, vi } from 'vitest';

// Chat de suporte (/suporte): regras que não podem quebrar sem ninguém ver.

vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(async () => null),
  updateOrder: vi.fn(async () => ({ success: true })),
}));
let pedidosDoTelefone = [];
vi.mock('@/lib/orderLookup', async (orig) => ({
  ...(await orig()),
  findOrdersByPhone: vi.fn(async () => pedidosDoTelefone),
}));
vi.mock('@/lib/agentSuporte', () => ({
  classificarIntencao: vi.fn(async () => ({ intencao: 'CADE_MINHA_MUSICA', detalhe: '' })),
}));
vi.mock('@/lib/ajustePago', async (orig) => ({
  ...(await orig()),
  criarCobrancaAjuste: vi.fn(async () => ({ ok: true, txid: 'A'.repeat(30), pixCopiaECola: '000201PIX', valor: 1.99 })),
}));

const { orderIdValido, responderChat, saudacao, assinaturaAudio, listaDePedidos, transcricaoValida, MENU } = await import('@/lib/suporteChat');
import { beforeEach } from 'vitest';
beforeEach(() => { pedidosDoTelefone = []; });
const { criarCobrancaAjuste } = await import('@/lib/ajustePago');

const pago = { id: 'abcdefghijklmnopqrst', paymentStatus: 'PAGAMENTO_APROVADO', audioFiles: ['https://x/1.mp3'], lyrics: 'letra', customerName: 'Maria Silva', honoreeName: 'João' };

describe('orderIdValido', () => {
  it('aceita só o id longo do pedido, nunca o número NS- (adivinhável)', () => {
    expect(orderIdValido('abcdefghijklmnopqrst')).toBe(true);
    expect(orderIdValido('NS-2026-1234-AB')).toBe(false);
    expect(orderIdValido('123')).toBe(false);
    expect(orderIdValido("abc' or 1=1 --xxxxxx")).toBe(false);
  });
});

describe('saudacao', () => {
  it('cumprimenta pelo primeiro nome e mostra o menu', () => {
    const msgs = saudacao(pago);
    expect(msgs[0].texto).toContain('Oi, Maria!');
    expect(msgs[1].opcoes).toEqual(MENU);
  });
});

describe('ajustes', () => {
  it('pedido não pago não gera Pix de ajuste', async () => {
    const r = await responderChat({ ...pago, paymentStatus: 'AGUARDANDO_PAGAMENTO' }, { acao: 'opcao', opcao: 'estilo:Pagode' });
    expect(criarCobrancaAjuste).not.toHaveBeenCalled();
    expect(r.mensagens[0].texto).toMatch(/aguardando o pagamento/);
  });

  it('troca de ritmo pergunta antes se mantém o clima atual da música', async () => {
    criarCobrancaAjuste.mockClear();
    const r = await responderChat({ ...pago, musicMood: 'Emocionante' }, { acao: 'opcao', opcao: 'estilo:reggae' });
    expect(criarCobrancaAjuste).not.toHaveBeenCalled();
    expect(r.mensagens[0].texto).toContain('clima *Emocionante*');
    const ids = r.mensagens[0].opcoes.map((o) => o.id);
    expect(ids[0]).toBe('clima:Reggae|manter');
    expect(ids).toContain('clima:Reggae|Alegre');
    expect(ids).not.toContain('clima:Reggae|Emocionante');
  });

  it('manter o clima: Pix só com o ritmo novo', async () => {
    const comClima = { ...pago, musicMood: 'Emocionante' };
    const r = await responderChat(comClima, { acao: 'opcao', opcao: 'clima:Reggae|manter' });
    expect(criarCobrancaAjuste).toHaveBeenCalledWith(comClima, { tipo: 'ritmo', estilo: 'Reggae' }, {}, { liberado: true });
    expect(r.mensagens[0].texto).toContain('mantendo o clima *Emocionante*');
  });

  it('troca de ritmo em pedido pago gera o Pix de R$ 1,99 e espera o pagamento (com clima novo)', async () => {
    const r = await responderChat(pago, { acao: 'opcao', opcao: 'clima:Samba / Pagode|Alegre' });
    expect(criarCobrancaAjuste).toHaveBeenLastCalledWith(pago, { tipo: 'ritmo', estilo: 'Samba / Pagode', clima: 'Alegre' }, {}, { liberado: true });
    expect(r.mensagens.find((m) => m.tipo === 'pix')).toMatchObject({ valor: 1.99 });
    expect(r.aguardar).toEqual({ tipo: 'pagamento', txid: 'A'.repeat(30), kind: 'ajuste' });
  });

  it('"outro ritmo" coloca a conversa no modo ritmo', async () => {
    const r = await responderChat(pago, { acao: 'opcao', opcao: 'ritmo_outro' });
    expect(r.modo).toBe('ritmo');
  });
});

describe('assinaturaAudio', () => {
  it('muda quando o áudio muda e é vazia sem áudio', () => {
    expect(assinaturaAudio({})).toBe('');
    expect(assinaturaAudio({ audioFiles: ['a'] })).not.toBe(assinaturaAudio({ audioFiles: ['b'] }));
  });
});

describe('listaDePedidos', () => {
  it('lista os pedidos do número para o cliente escolher, com nome, data e situação', () => {
    const msg = listaDePedidos([
      { ...pago, createdAt: '2026-11-24T21:14:00.000Z' },
      { id: 'zyxwvutsrqponmlkjihg', honoreeName: 'Ana', paymentStatus: 'AGUARDANDO_PAGAMENTO', audioFiles: ['x'], createdAt: '2026-11-20T12:00:00.000Z' },
    ]);
    expect(msg.texto).toMatch(/Achei 2 pedidos/);
    expect(msg.opcoes[0]).toEqual({ id: 'pedido:abcdefghijklmnopqrst', label: 'Música de João · 24/11/2026 · paga' });
    expect(msg.opcoes[1].label).toBe('Música de Ana · 20/11/2026 · aguardando pagamento');
  });
});

describe('baixar', () => {
  it('não oferece mais envio pelo WhatsApp', async () => {
    const r = await responderChat(pago, { acao: 'opcao', opcao: 'enviar_whatsapp' });
    expect(JSON.stringify(r)).not.toMatch(/WhatsApp \(final/);
  });
});

describe('enquanto espera', () => {
  it('"cadê?" durante a gravação do ajuste responde sobre a gravação, não lista músicas antigas', async () => {
    const r = await responderChat({ ...pago, musicStyle: 'Pagode' }, { acao: 'texto', texto: 'cade pedi pra mudar o ritmo', aguardando: { tipo: 'musica', kind: 'pedido' } });
    expect(r.mensagens[0].texto).toMatch(/gravando sua nova versão em \*Pagode\*/);
    expect(r.mensagens.some((m) => m.tipo === 'audio')).toBe(false);
  });

  it('esperando o Pix do ajuste: avisa que está esperando o pagamento', async () => {
    const r = await responderChat(pago, { acao: 'texto', texto: 'e aí?', aguardando: { tipo: 'pagamento', kind: 'ajuste' } });
    expect(r.mensagens[0].texto).toMatch(/esperando o Pix do ajuste cair/);
  });
});

describe('transcricaoValida', () => {
  it('descarta frase fantasma do Whisper em áudio mudo', () => {
    expect(transcricaoValida('Legendas pela comunidade do Amara.org')).toBe(false);
    expect(transcricaoValida('...')).toBe(false);
    expect(transcricaoValida('quero mudar o ritmo pra pagode')).toBe(true);
  });
});

describe('pedido com música bônus', () => {
  const principal = { ...pago, customerPhone: '94991234567', musicStyle: 'Sertanejo', createdAt: '2026-11-24T21:14:00.000Z' };
  const bonus = { id: 'bonusbonusbonus12345', customerPhone: '94991234567', honoreeName: 'João', musicStyle: 'Pagode', isSecondGeneration: true, parentOrderId: pago.id, paymentStatus: 'PAGAMENTO_APROVADO', audioFiles: ['https://x/b.mp3'], lyrics: 'l', createdAt: '2026-11-24T22:00:00.000Z' };

  it('a lista mostra o principal com a bônus junto, não como pedido separado', () => {
    const msg = listaDePedidos([principal, bonus, { id: 'outroPedido123456789', honoreeName: 'Ana', paymentStatus: 'PAGO', audioFiles: ['y'], createdAt: '2026-11-20T12:00:00.000Z' }]);
    expect(msg.texto).toMatch(/Achei 2 pedidos/);
    expect(msg.opcoes[0].label).toMatch(/com bônus$/);
  });

  it('"Mudar o ritmo" pergunta qual das duas músicas', async () => {
    pedidosDoTelefone = [principal, bonus];
    const r = await responderChat(principal, { acao: 'opcao', opcao: 'ritmo' });
    expect(r.mensagens[0].opcoes.map((o) => o.id)).toEqual([`alvo:${pago.id}:ritmo`, 'alvo:bonusbonusbonus12345:ritmo']);
  });

  it('depois de escolher, mostra os ritmos sem perguntar de novo', async () => {
    pedidosDoTelefone = [principal, bonus];
    const r = await responderChat(bonus, { acao: 'opcao', opcao: 'ritmo', escolhido: true });
    expect(r.mensagens[0].opcoes.some((o) => o.id === 'estilo:Pagode')).toBe(true);
  });

  it('baixar entrega só as músicas desse pedido (principal + bônus)', async () => {
    pedidosDoTelefone = [principal, bonus, { id: 'outroPedido123456789', customerPhone: '94991234567', honoreeName: 'Ana', paymentStatus: 'PAGO', audioFiles: ['y'] }];
    const r = await responderChat(principal, { acao: 'opcao', opcao: 'baixar' });
    const audios = r.mensagens.filter((m) => m.tipo === 'audio').map((m) => m.url);
    expect(audios.some((u) => u.includes('outroPedido'))).toBe(false);
    expect(audios.some((u) => u.includes('bonusbonus'))).toBe(true);
  });
});

describe('início com vários pedidos no número', () => {
  const p1 = { ...pago, customerPhone: '94991234567', createdAt: '2026-11-24T21:14:00.000Z' };
  const p2 = { id: 'outroPedido123456789', customerPhone: '94991234567', honoreeName: 'Ana', paymentStatus: 'PAGO', audioFiles: ['y'], createdAt: '2026-11-20T12:00:00.000Z' };

  it('voltando pelo navegador (sem link) lista os pedidos antes', async () => {
    pedidosDoTelefone = [p1, p2];
    const r = await responderChat(p1, { acao: 'inicio', listar: true });
    expect(r.mensagens[1].texto).toMatch(/Achei 2 pedidos/);
    expect(r.escolherPedido).toHaveLength(2);
  });

  it('pelo link do pedido: saúda esse pedido e manda a lista para trocar', async () => {
    pedidosDoTelefone = [p1, p2];
    const r = await responderChat(p1, { acao: 'inicio' });
    expect(r.mensagens[0].texto).toMatch(/Já encontrei seu pedido/);
    expect(r.escolherPedido).toHaveLength(2);
  });
});

describe('vídeo feito dentro do chat', () => {
  const comVideo = { ...pago, hasVideoAccess: true, audioFiles: ['https://x/1.mp3', 'https://x/2.mp3'] };

  it('com vídeo liberado, oferece fazer o vídeo por aqui e mantém o link do pedido', async () => {
    const r = await responderChat(comVideo, { acao: 'texto', texto: 'não consigo fazer o vídeo' });
    expect(r.mensagens[0].opcoes.map((o) => o.id)).toContain('video_chat');
    expect(r.mensagens.some((m) => m.tipo === 'link' && m.url === `/entrega?orderId=${comVideo.id}`)).toBe(true);
  });

  it('"Fazer meu vídeo por aqui" liga o modo vídeo com as músicas do pedido pelo proxy', async () => {
    const r = await responderChat(comVideo, { acao: 'opcao', opcao: 'video_chat' });
    expect(r.video.orderId).toBe(comVideo.id);
    expect(r.video.minimo).toBe(3);
    expect(r.video.maximo).toBe(20);
    expect(r.video.faixas).toHaveLength(2);
    expect(r.video.faixas[0]).toMatch(new RegExp(`^/api/audio/proxy\\?orderId=${comVideo.id}&faixa=0&v=`));
    expect(r.video.faixas.join(' ')).not.toContain('https://x/');
  });

  it('sem vídeo liberado não liga o modo vídeo, só manda o link', async () => {
    const r = await responderChat(pago, { acao: 'opcao', opcao: 'video_chat' });
    expect(r.video).toBeUndefined();
    expect(r.mensagens.find((m) => m.tipo === 'link').url).toBe(`/entrega?orderId=${pago.id}`);
  });

  it('pedido não pago não faz vídeo pelo chat, mesmo com o vídeo marcado', async () => {
    const naoPago = { ...comVideo, paymentStatus: 'AGUARDANDO_PAGAMENTO' };
    const r = await responderChat(naoPago, { acao: 'opcao', opcao: 'video_chat' });
    expect(r.video).toBeUndefined();
  });

  it('foto mandada solta em pedido com vídeo oferece montar o vídeo', async () => {
    const r = await responderChat(comVideo, { acao: 'comprovante' });
    expect(r.mensagens[0].opcoes.map((o) => o.id)).toContain('video_chat');
  });

  it('a IA (fazer_video) recebe a mesma oferta', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    const r = await executarFerramenta('fazer_video', {}, { pedido: comVideo });
    expect(r.mensagens[0].opcoes.map((o) => o.id)).toContain('video_chat');
  });
});

describe('foto ou vídeo', () => {
  it('manda para a página da música trocar as fotos', async () => {
    const r = await responderChat(pago, { acao: 'texto', texto: 'só quero tirar uma foto que ficou errado' });
    expect(r.mensagens.some((m) => m.tipo === 'link' && m.url.includes('/entrega?orderId='))).toBe(true);
  });

  it('"e o vídeo?" manda o link do pedido e diz que o vídeo é gerado na plataforma', async () => {
    const r = await responderChat(pago, { acao: 'texto', texto: 'e o vídeo? quero o vídeo com as fotos' });
    expect(r.mensagens.find((m) => m.tipo === 'link').url).toBe(`/entrega?orderId=${pago.id}`);
    expect(r.mensagens[0].texto).toMatch(/plataforma/);
  });

  it('a IA usa a mesma resposta (fazer_video) e o nome antigo link_fotos continua valendo', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    const novo = await executarFerramenta('fazer_video', {}, { pedido: pago });
    const antigo = await executarFerramenta('link_fotos', {}, { pedido: pago });
    expect(novo.mensagens.find((m) => m.tipo === 'link').url).toBe(`/entrega?orderId=${pago.id}`);
    expect(antigo).toEqual(novo);
    expect(await executarFerramenta('fazer_video', {}, {})).toEqual({ erro: 'sem_pedido_aberto' });
  });
});

describe('ensinar a sair do navegador do WhatsApp', () => {
  it('Android: passo a passo e botão "Abrir no Chrome" com a mesma página', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    const r = await executarFerramenta('ensinar_navegador', {}, { dispositivo: 'android', urlAtual: 'https://nsmusic.ia.br/suporte?pedido=abc' });
    expect(r.mensagens[0].texto).toMatch(/Abrir no Chrome/);
    expect(r.mensagens.find((m) => m.tipo === 'link').url).toMatch(/^intent:\/\/nsmusic\.ia\.br\/suporte\?pedido=abc#Intent;scheme=https;/);
  });

  it('iPhone: manda abrir no Safari, sem link intent', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    const r = await executarFerramenta('ensinar_navegador', {}, { dispositivo: 'ios' });
    expect(r.mensagens[0].texto).toMatch(/Safari/);
    expect(r.mensagens.some((m) => m.tipo === 'link')).toBe(false);
  });

  it('ferramenta que precisa de pedido não roda sem pedido aberto', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    expect(await executarFerramenta('enviar_musicas', {}, {})).toEqual({ erro: 'sem_pedido_aberto' });
  });
});

describe('fecho de atendimento bem-sucedido', () => {
  it('"Consegui, obrigado!" depois da entrega agradece, pede indicação e mostra o Instagram', async () => {
    const entrega = await responderChat(pago, { acao: 'opcao', opcao: 'baixar' });
    const botoes = entrega.mensagens.at(-1).opcoes.map((o) => o.id);
    expect(botoes).toContain('deu_certo');

    const r = await responderChat(pago, { acao: 'opcao', opcao: 'deu_certo' });
    expect(r.mensagens.find((m) => m.tipo === 'link').url).toBe('https://www.instagram.com/_nsmusic');
    expect(r.mensagens.find((m) => m.tipo === 'whatsapp').url).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(r.mensagens.map((m) => m.texto || '').join(' ')).toMatch(/indica/i);
  });

  it('"Ficou perfeita!" depois de um ajuste também fecha com o agradecimento', async () => {
    const r = await responderChat(pago, { acao: 'opcao', opcao: 'gostei' });
    expect(r.mensagens.some((m) => m.url === 'https://www.instagram.com/_nsmusic')).toBe(true);
  });

  it('a IA pode fechar o atendimento mesmo sem pedido aberto', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    const r = await executarFerramenta('agradecer_cliente', {}, {});
    expect(r.mensagens.some((m) => m.url === 'https://www.instagram.com/_nsmusic')).toBe(true);
  });
});

describe('faixasParaEntregar (músicas pelo WhatsApp)', () => {
  it('pedido pago devolve os MP3 do proxy; não pago não devolve nada', async () => {
    const { faixasParaEntregar } = await import('@/lib/suporteChat');
    const ok = await faixasParaEntregar(pago);
    expect(ok.liberado).toBe(true);
    expect(ok.faixas[0].url).toMatch(/^\/api\/audio\/proxy\?orderId=abcdefghijklmnopqrst&faixa=0&.*download=/);
    const nao = await faixasParaEntregar({ ...pago, paymentStatus: 'AGUARDANDO_PAGAMENTO' });
    expect(nao).toEqual({ liberado: false, faixas: [] });
  });
});

describe('prévia de 60 s antes de pagar', () => {
  const naoPago = { ...pago, paymentStatus: 'AGUARDANDO_PAGAMENTO', audioFiles: ['https://x/1.mp3', 'https://x/2.mp3'], honoreeName: 'Maria Vitória' };

  it('"quero ouvir" num pedido não pago mostra a prévia das 2 versões, pergunta se gostou e dá os caminhos para pagar', async () => {
    const r = await responderChat(naoPago, { acao: 'opcao', opcao: 'baixar' });
    const audios = r.mensagens.filter((m) => m.tipo === 'audio');
    expect(audios).toHaveLength(2);
    expect(audios.every((a) => a.previa === 60 && a.url.startsWith(`/api/audio/proxy?orderId=${naoPago.id}&faixa=`))).toBe(true);
    expect(r.mensagens.some((m) => m.tipo === 'arquivo')).toBe(false);
    expect(r.mensagens.some((m) => m.tipo === 'pix')).toBe(false);
    const pergunta = r.mensagens.find((m) => /Gostou\?/.test(m.texto || ''));
    expect(pergunta.opcoes.map((o) => o.id)).toContain('quero_completas');
    expect(r.mensagens.find((m) => m.tipo === 'link').url).toBe(`/entrega?orderId=${naoPago.id}`);
  });
});

describe('nova versão depois do ajuste pago', () => {
  it('só mostra como nova versão o áudio da gravação que o ajuste pediu', async () => {
    const { acaoNovaVersao, assinaturaAudio } = await import('@/lib/suporteChat');
    const supa = await import('@/lib/supabaseDb');
    const antes = { ...pago, audioFiles: ['https://x/antiga.mp3'] };
    const assinatura = assinaturaAudio(antes);
    const base = { ...pago, productionStatus: 'AUDIO_GERADO', ajustesAplicados: [{ ok: true, taskId: 'task_ajuste', assinaturaAntes: assinatura }] };

    supa.getOrder.mockResolvedValueOnce({ ...base, audioFiles: ['https://x/arquivada-antiga.mp3'], sunoTaskId: 'task_outra' });
    expect((await acaoNovaVersao(pago.id, assinatura, {})).pronto).toBe(false);

    supa.getOrder.mockResolvedValueOnce({ ...base, audioFiles: ['https://x/nova.mp3'], sunoTaskId: 'task_ajuste' });
    expect((await acaoNovaVersao(pago.id, assinatura, {})).pronto).toBe(true);
  });
});

describe('enviar_musicas com ajuste pago ainda gravando', () => {
  const agora = Date.now();
  const comAjuste = (minutosAtras, audio = ['https://x/1.mp3']) => {
    const base = { ...pago, audioFiles: ['https://x/1.mp3'] };
    return {
      ...pago,
      audioFiles: audio,
      ajustesAplicados: [{ txid: 'T'.repeat(30), ok: true, taskId: 'kie_1', assinaturaAntes: assinaturaAudio(base), pagoEm: new Date(agora - minutosAtras * 60000).toISOString() }],
    };
  };

  it('não manda a versão antiga: espera a nova ficar pronta', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    const p = comAjuste(3);
    const r = await executarFerramenta('enviar_musicas', {}, { pedido: p, ctx: { lista: [p], grupo: [p], liberado: true } });
    expect(r.mensagens.some((m) => m.tipo === 'audio' || m.tipo === 'arquivo')).toBe(false);
    expect(r.aguardar).toEqual({ tipo: 'musica', assinatura: p.ajustesAplicados[0].assinaturaAntes });
  });

  it('ajuste atrasado: avisa o dono uma vez e não manda a antiga', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    const { updateOrder } = await import('@/lib/supabaseDb');
    updateOrder.mockClear();
    const p = comAjuste(40);
    const r = await executarFerramenta('enviar_musicas', {}, { pedido: p, ctx: { lista: [p], grupo: [p], liberado: true } });
    expect(r.mensagens.some((m) => m.tipo === 'audio' || m.tipo === 'arquivo')).toBe(false);
    expect(updateOrder).toHaveBeenCalledWith(p.id, { ajusteAtrasoAvisado: 'T'.repeat(30) }, expect.anything());
  });

  it('nova versão já chegou: manda normalmente', async () => {
    const { executarFerramenta } = await import('@/lib/suporteChat');
    const p = comAjuste(3, ['https://x/nova1.mp3', 'https://x/nova2.mp3']);
    const r = await executarFerramenta('enviar_musicas', {}, { pedido: p, ctx: { lista: [p], grupo: [p], liberado: true } });
    expect(r.mensagens.filter((m) => m.tipo === 'audio')).toHaveLength(2);
    expect(r.aguardar).toBeUndefined();
  });
});

describe('nova versão de ajuste pago que não chegou sozinha', () => {
  it('enquanto grava, puxa o resultado do provedor e mostra a versão nova quando entrar', async () => {
    const { getOrder } = await import('@/lib/supabaseDb');
    const { acaoNovaVersao, assinaturaAudio } = await import('@/lib/suporteChat');
    const antes = { ...pago, audioFiles: ['https://x/antiga.mp3'], productionStatus: 'GERANDO_AUDIO', sunoTaskId: 'tarefa-ajuste', sunoRequestedAt: new Date(Date.now() - 5 * 60000).toISOString(), ajustesAplicados: [] };
    const assinatura = assinaturaAudio(antes);
    antes.ajustesAplicados = [{ ok: true, taskId: 'tarefa-ajuste', assinaturaAntes: assinatura, pagoEm: new Date().toISOString() }];
    const depois = { ...antes, audioFiles: ['https://x/nova.mp3'], productionStatus: 'AUDIO_GERADO' };
    getOrder.mockResolvedValueOnce(antes).mockResolvedValueOnce(depois);
    const puxarResultado = vi.fn(async () => true);
    const r = await acaoNovaVersao(antes.id, assinatura, {}, { puxarResultado });
    expect(puxarResultado).toHaveBeenCalledWith(antes, {});
    expect(r.pronto).toBe(true);
  });

  it('ainda gravando: não está pronta e devolve a tarefa', async () => {
    const { getOrder } = await import('@/lib/supabaseDb');
    const { acaoNovaVersao, assinaturaAudio } = await import('@/lib/suporteChat');
    const antes = { ...pago, productionStatus: 'GERANDO_AUDIO', sunoTaskId: 't2' };
    getOrder.mockResolvedValueOnce(antes);
    const r = await acaoNovaVersao(antes.id, assinaturaAudio(antes), {}, { puxarResultado: async () => false });
    expect(r).toEqual({ pronto: false, taskId: 't2' });
  });
});
