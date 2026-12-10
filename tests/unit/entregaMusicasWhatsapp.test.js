import { describe, it, expect, vi, afterEach } from 'vitest';
import { entregarMusicasNoWhatsapp, pedidoDoPayload, payloadReceberMusicas, mesmoTelefone } from '@/lib/entregaMusicasWhatsapp';
import { pedidosDeEntrega, remetentesDoNumeroOficial } from '@/lib/suporteBotaoCloud';
import { sendCloudApiTemplate, enviarPagamentoConfirmadoCloud, modeloEntregaParaMeta, modeloPagamentoLinkParaMeta } from '@/lib/whatsappCloudApi';

// Botão "Receber minhas músicas" do aviso de pagamento: as músicas chegam em áudio no WhatsApp oficial.

const ID = 'abcdefghijklmnopqrst';
const pedido = { id: ID, customerPhone: '(94) 99123-4567', honoreeName: 'João', paymentStatus: 'PAGAMENTO_APROVADO', audioFiles: ['a', 'b'] };
const faixas = [{ url: `/api/audio/proxy?orderId=${ID}&faixa=0&download=v1.mp3`, nome: 'v1.mp3' }, { url: `/api/audio/proxy?orderId=${ID}&faixa=1&download=v2.mp3`, nome: 'v2.mp3' }];

function deps(over = {}) {
  return {
    getOrder: vi.fn(async () => pedido),
    faixasParaEntregar: vi.fn(async () => ({ liberado: true, faixas })),
    enviarMensagemCloud: vi.fn(async () => ({ success: true })),
    enviarBotaoSuporteCloud: vi.fn(async () => ({ success: true })),
    reservarEnvio: vi.fn(async () => true),
    ...over,
  };
}

describe('payload e telefone', () => {
  it('lê o id do pedido só do payload do botão de receber músicas', () => {
    expect(pedidoDoPayload(payloadReceberMusicas(ID))).toBe(ID);
    expect(pedidoDoPayload('outra_coisa')).toBe('');
    expect(pedidoDoPayload('receber_musicas:../../x')).toBe('');
  });

  it('reconhece o mesmo número com e sem o nono dígito', () => {
    expect(mesmoTelefone('559491234567', '(94) 99123-4567')).toBe(true);
    expect(mesmoTelefone('5594991234567', '94991234567')).toBe(true);
    expect(mesmoTelefone('5511991234567', '94991234567')).toBe(false);
  });
});

describe('entregarMusicasNoWhatsapp', () => {
  it('pedido pago: 1 mensagem só, com o link do pedido e o tutorial do navegador (sem áudios — 10/12/2026)', async () => {
    const d = deps();
    const r = await entregarMusicasNoWhatsapp('559491234567', ID, { NEXT_PUBLIC_SITE_URL: 'https://nsmusic.ia.br' }, d);
    expect(r).toEqual({ enviado: true, audios: 0 });
    expect(d.enviarMensagemCloud).toHaveBeenCalledTimes(1);
    const msg = d.enviarMensagemCloud.mock.calls[0][1];
    expect(msg.type).toBe('interactive');
    expect(msg.interactive.action.parameters.url).toBe(`https://nsmusic.ia.br/entrega?orderId=${ID}`);
    expect(msg.interactive.body.text).toMatch(/Abrir no navegador/);
  });

  it('número diferente do pedido não recebe as músicas', async () => {
    const d = deps();
    const r = await entregarMusicasNoWhatsapp('5511988887777', ID, {}, d);
    expect(r.motivo).toBe('telefone_diferente');
    expect(d.enviarMensagemCloud).not.toHaveBeenCalled();
  });

  it('pedido não pago não recebe as músicas (vai o botão do atendimento)', async () => {
    const d = deps({ faixasParaEntregar: vi.fn(async () => ({ liberado: false, faixas: [] })) });
    const r = await entregarMusicasNoWhatsapp('559491234567', ID, {}, d);
    expect(r.motivo).toBe('nao_pago');
    expect(d.enviarMensagemCloud).not.toHaveBeenCalled();
    expect(d.enviarBotaoSuporteCloud).toHaveBeenCalled();
  });

  it('toque repetido não manda as músicas de novo', async () => {
    const d = deps({ reservarEnvio: vi.fn(async () => false) });
    const r = await entregarMusicasNoWhatsapp('559491234567', ID, {}, d);
    expect(r.motivo).toBe('ja_enviado');
    expect(d.enviarMensagemCloud).not.toHaveBeenCalled();
  });
});

describe('webhook do número oficial', () => {
  const corpo = (mensagens) => ({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { metadata: { phone_number_id: 'PN' }, messages: mensagens } }] }],
  });

  it('separa o toque em "Receber minhas músicas" das mensagens comuns', () => {
    const body = corpo([
      { from: '559491234567', type: 'button', button: { payload: payloadReceberMusicas(ID), text: 'Receber minhas músicas' } },
      { from: '5511988887777', type: 'text', text: { body: 'oi' } },
    ]);
    expect(pedidosDeEntrega(body, 'PN')).toEqual([{ de: '559491234567', orderId: ID }]);
    expect(remetentesDoNumeroOficial(body, 'PN')).toEqual(['559491234567', '5511988887777']);
    expect(pedidosDeEntrega(body, 'OUTRO')).toEqual([]);
  });
});

describe('aviso de pagamento com os botões', () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = { WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: 'PN', NEXT_PUBLIC_SITE_URL: 'https://nsmusic.ia.br' };

  it('manda o payload com o pedido no botão de resposta e o id no botão de link', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ messages: [{ id: 'x' }] }) }));
    vi.stubGlobal('fetch', fetchMock);
    await sendCloudApiTemplate('94991234567', 'entrega_musicas_nsmusic', ['Maria'], { botoes: [{ tipo: 'quick_reply', payload: payloadReceberMusicas(ID) }, { tipo: 'url', parametro: ID }] }, env);
    const corpoEnviado = JSON.parse(fetchMock.mock.calls[0][1].body);
    const botoes = corpoEnviado.template.components.filter((c) => c.type === 'button');
    expect(botoes).toEqual([
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: `receber_musicas:${ID}` }] },
      { type: 'button', sub_type: 'url', index: '1', parameters: [{ type: 'text', text: ID }] },
    ]);
  });

  it('tenta o aviso só com link primeiro e, se a Meta ainda não aprovou, usa o aviso de sempre', async () => {
    const nomes = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      const nome = JSON.parse(init.body).template.name;
      nomes.push(nome);
      return nome === 'pagamento_link_nsmusic'
        ? { ok: false, status: 404, json: async () => ({ error: { message: 'Template name does not exist' } }) }
        : { ok: true, json: async () => ({ messages: [{ id: 'x' }] }) };
    }));
    const r = await enviarPagamentoConfirmadoCloud('94991234567', { cliente: 'Maria', homenageado: 'João', orderId: ID }, env);
    expect(r.success).toBe(true);
    expect(nomes[0]).toBe('pagamento_link_nsmusic');
    expect(nomes[1]).toBe('confirmacao_pagamento_v2');
    expect(nomes).not.toContain('entrega_musicas_nsmusic');
  });

  it('modelo para a Meta: utilidade, resposta rápida antes do link do pedido', () => {
    const m = modeloEntregaParaMeta();
    expect(m.category).toBe('UTILITY');
    const botoes = m.components.find((c) => c.type === 'BUTTONS').buttons;
    expect(botoes.map((b) => b.type)).toEqual(['QUICK_REPLY', 'URL']);
    expect(botoes[1].url).toBe('https://nsmusic.ia.br/entrega?orderId={{1}}');
  });
});

describe('aviso de pagamento só com link (10/12/2026)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('modelo para a Meta: utilidade, link do pedido e do suporte, com o tutorial do navegador', () => {
    const m = modeloPagamentoLinkParaMeta();
    expect(m).toMatchObject({ name: 'pagamento_link_nsmusic', category: 'UTILITY', language: 'pt_BR' });
    const corpo = m.components.find((c) => c.type === 'BODY').text;
    expect(corpo).toMatch(/pagamento foi efetuado com sucesso/);
    expect(corpo).toMatch(/3 pontinhos/);
    expect(corpo.length).toBeLessThanOrEqual(1024);
    const botoes = m.components.find((c) => c.type === 'BUTTONS').buttons;
    expect(botoes.map((b) => [b.type, b.url])).toEqual([
      ['URL', 'https://nsmusic.ia.br/entrega?orderId={{1}}'],
      ['URL', 'https://nsmusic.ia.br/suporte?pedido={{1}}'],
    ]);
  });

  it('envio: o id do pedido vai nos dois botões de link', async () => {
    const corpos = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => { corpos.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ messages: [{ id: 'x' }] }) }; }));
    const env = { WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: 'PN', NEXT_PUBLIC_SITE_URL: 'https://nsmusic.ia.br' };
    const r = await enviarPagamentoConfirmadoCloud('94991234567', { cliente: 'Maria', orderId: ID }, env);
    expect(r).toMatchObject({ success: true, template: 'pagamento_link' });
    expect(corpos).toHaveLength(1);
    const botoes = corpos[0].template.components.filter((c) => c.type === 'button');
    expect(botoes).toEqual([
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: ID }] },
      { type: 'button', sub_type: 'url', index: '1', parameters: [{ type: 'text', text: ID }] },
    ]);
  });
});
