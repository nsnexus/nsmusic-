import { describe, it, expect, vi } from 'vitest';
import {
  classificarBusca, filtroDaBusca, pedidoDaLinha, resumirPedido, agruparResultados, whatsappDoCliente, statusDaMusica,
} from '../../src/lib/atendimentoApp.js';
import { compartilharFaixa, urlDaFaixa } from '../../src/lib/atendimentoCliente.js';

describe('classificarBusca', () => {
  it('reconhece número do pedido, telefone, final e nome', () => {
    expect(classificarBusca('NS-MX3TJA1U-9554-2026')).toMatchObject({ tipo: 'pedido', valor: 'NS-MX3TJA1U-9554-2026' });
    expect(classificarBusca('mx3tja1u')).toMatchObject({ tipo: 'pedido', valor: 'MX3TJA1U' });
    expect(classificarBusca('(16) 98805-7199')).toEqual({ tipo: 'telefone', valor: '88057199' });
    expect(classificarBusca('+55 16 98805-7199')).toEqual({ tipo: 'telefone', valor: '88057199' });
    expect(classificarBusca('1688057199')).toEqual({ tipo: 'telefone', valor: '88057199' });
    expect(classificarBusca('9554')).toEqual({ tipo: 'final', valor: '9554' });
    expect(classificarBusca('Maria Silva')).toEqual({ tipo: 'nome', valor: 'Maria Silva' });
    expect(classificarBusca('')).toEqual({ tipo: 'recentes' });
    expect(classificarBusca('12')).toEqual({ tipo: 'curto' });
    expect(classificarBusca('a')).toEqual({ tipo: 'curto' });
  });

  it('reconhece o ID do Pix do comprovante / pedido de devolução (MED)', () => {
    expect(classificarBusca('E22896431202612040020 6IUef3617b6')).toEqual({ tipo: 'pix', valor: 'E228964312026120400206IUef3617b6' });
    expect(classificarBusca('e228964312026120400206IUef3617b6').tipo).toBe('pix');
  });

  it('nunca deixa passar caractere que quebra o filtro do banco', () => {
    const b = classificarBusca('ana),or(id.neq.0');
    expect(filtroDaBusca(b)).not.toMatch(/[()]/);
    const n = classificarBusca('José, (Zé)');
    expect(n.valor).toBe('José Zé');
  });
});

describe('filtroDaBusca', () => {
  it('telefone procura com e sem máscara', () => {
    expect(filtroDaBusca({ tipo: 'telefone', valor: '88057199' }))
      .toBe('customer_phone_digits.like.*88057199,customer_phone.like.*8805-7199,customer_phone.like.*88057199');
  });
  it('nome procura cliente e homenageado', () => {
    expect(filtroDaBusca({ tipo: 'nome', valor: 'Ana' })).toBe('customer_name.ilike.*Ana*,honoree_name.ilike.*Ana*');
  });
  it('recentes não filtra por texto', () => {
    expect(filtroDaBusca({ tipo: 'recentes' })).toBe('');
  });
});

const linha = (extra = {}) => ({
  id: 'p1', order_number: 'NS-AAA-1111-2026', customer_name: 'Maria', customer_phone: '(16) 98805-7199', honoree_name: 'José',
  production_status: 'AUDIO_GERADO', audio_files: ['u1', 'u2'], payment_status: 'PAGAMENTO_APROVADO', created_at: '2026-12-01T12:00:00Z',
  lyrics: 'letra', ...extra,
});

describe('resumirPedido', () => {
  it('monta o cartão com faixas, status e WhatsApp', () => {
    const r = resumirPedido(pedidoDaLinha(linha()));
    expect(r).toMatchObject({ numero: 'NS-AAA-1111-2026', cliente: 'Maria', homenageado: 'José', pago: true, whatsapp: '5516988057199', telefone: '(16) 98805-7199' });
    expect(r.status.codigo).toBe('pronta');
    expect(r.faixas.map((f) => f.nomeArquivo)).toEqual(['Musica-Jose-versao-1.mp3', 'Musica-Jose-versao-2.mp3']);
  });

  it('pedido sem áudio mostra gerando ou falha', () => {
    expect(statusDaMusica({ productionStatus: 'GERANDO_AUDIO' }, 0).codigo).toBe('gerando');
    expect(statusDaMusica({ sunoError: 'kie_502' }, 0).codigo).toBe('falha');
    expect(statusDaMusica({}, 0).codigo).toBe('sem_musica');
  });

  it('mostra ajuste ainda gravando', () => {
    const p = pedidoDaLinha(linha({ ajustes: [{ tipo: 'letra', ok: true, pagoEm: '2026-12-01T13:00:00Z' }] }));
    const r = resumirPedido(p, { ajuste: { atrasado: true } });
    expect(r.ajuste).toMatchObject({ tipo: 'letra', gravando: true, atrasado: true });
  });

  it('mostra as provas de entrega', () => {
    const r = resumirPedido(pedidoDaLinha(linha({ paid_at: '2026-12-03T21:20:00Z', preview_listened_at: '2026-12-03T21:00:00Z', delivery_viewed_at: '2026-12-03T21:22:00Z' })));
    expect(r.entrega).toMatchObject({ pagoEm: '2026-12-03T21:20:00Z', ouviuPreviaEm: '2026-12-03T21:00:00Z', abriuEntregaEm: '2026-12-03T21:22:00Z', avisoPagamentoEm: null });
  });

  it('telefone inválido não vira link de WhatsApp', () => {
    expect(whatsappDoCliente('123')).toBe('');
    expect(whatsappDoCliente('5516988057199')).toBe('5516988057199');
  });
});

describe('agruparResultados', () => {
  it('pendura o bônus no principal, mesmo vindo da consulta de filhos', () => {
    const principal = pedidoDaLinha(linha());
    const bonus = pedidoDaLinha(linha({ id: 'b1', order_number: 'NS-BBB', parent_order_id: 'p1', is_second: true, audio_files: ['x'] }));
    const grupos = agruparResultados([principal], [bonus]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0].bonus.map((b) => b.id)).toEqual(['b1']);
    const cartao = resumirPedido(grupos[0].principal, { bonus: grupos[0].bonus });
    expect(cartao.bonus).toEqual([expect.objectContaining({ orderId: 'b1', rotulo: 'Bônus 1' })]);
  });

  it('bônus sem o principal na busca aparece sozinho', () => {
    const bonus = pedidoDaLinha(linha({ id: 'b1', parent_order_id: 'outro', is_second: true }));
    expect(agruparResultados([bonus]).map((g) => g.principal.id)).toEqual(['b1']);
  });
});

describe('compartilharFaixa', () => {
  const faixa = { orderId: 'p1', faixa: 1, nomeArquivo: 'Musica-Jose-versao-2.mp3' };
  const fetcher = vi.fn(async () => ({ ok: true, blob: async () => new Blob([new Uint8Array(5000)], { type: 'audio/mpeg' }) }));

  it('baixa pelo proxy e abre o compartilhar com o MP3', async () => {
    const share = vi.fn(async () => {});
    const r = await compartilharFaixa(faixa, { nav: { share, canShare: () => true }, fetcher });
    expect(r).toBe('enviado');
    expect(fetcher).toHaveBeenCalledWith(urlDaFaixa(faixa, { baixar: true }));
    expect(share.mock.calls[0][0].files[0].name).toBe('Musica-Jose-versao-2.mp3');
  });

  it('pede um toque novo quando o Android recusa por demora', async () => {
    const erro = Object.assign(new Error('x'), { name: 'NotAllowedError' });
    const r = await compartilharFaixa(faixa, { nav: { share: async () => { throw erro; }, canShare: () => true }, fetcher });
    expect(r).toBe('toque_de_novo');
  });
});

describe('historicoDeVersoes', () => {
  it('diz se a versão atual foi pedida pelo bot ou pelo painel', async () => {
    const { historicoDeVersoes } = await import('../../src/lib/atendimentoApp.js');
    const base = { sunoRequestedAt: '2026-12-05T08:00:00Z', productionStatus: 'AUDIO_GERADO', sunoProvider: 'kie' };
    const bot = historicoDeVersoes({ ...base, sunoTaskId: 't-bot', ajustesAplicados: [{ taskId: 't-bot', tipo: 'letra', pagoEm: '2026-12-05T13:49:00Z', ok: true }] });
    expect(bot.atual).toMatchObject({ por: 'bot', tipo: 'letra', em: '2026-12-05T13:49:00Z', provedor: 'kie' });
    const painel = historicoDeVersoes({ ...base, sunoTaskId: 't-p', geracoesPeloPainel: [{ taskId: 't-p', em: '2026-12-05T15:00:00Z' }], ajustesAplicados: [{ taskId: 't-bot', tipo: 'letra', pagoEm: '2026-12-05T13:49:00Z', ok: true }] });
    expect(painel.atual.por).toBe('painel');
    expect(painel.pedidos.map((v) => v.por)).toEqual(['painel', 'bot']);
    expect(historicoDeVersoes({ ...base, sunoTaskId: 'outra' }).atual.por).toBe('cliente');
  });
});

describe('janelaDoE2e (plano B da busca por ID de Pix)', () => {
  it('tira a hora do Pix do próprio ID (UTC) e monta a janela para procurar pedidos pagos', async () => {
    const { janelaDoE2e } = await import('@/lib/atendimentoApp');
    // Pedido de devolução real: Pix de 03/12/2026 21:20 (Brasília) = 04/12 00:20 UTC.
    const j = janelaDoE2e('E228964312026120400206IUef3617b6');
    expect(j.horario).toBe('2026-12-04T00:20:00.000Z');
    expect(j.de).toBe('2026-12-04T00:15:00.000Z');
    expect(j.ate).toBe('2026-12-04T01:00:00.000Z');
  });

  it('ID sem data válida não monta janela', async () => {
    const { janelaDoE2e } = await import('@/lib/atendimentoApp');
    expect(janelaDoE2e('E22896431202613990099abcdefghijk')).toBeNull();
    expect(janelaDoE2e('pedido')).toBeNull();
  });
});

describe('faixa nova não vem do cache (ajuste de 05/12/2026)', () => {
  it('a URL da faixa muda quando o pedido ganha uma versão nova', async () => {
    const { faixasDoPedido } = await import('@/lib/atendimentoApp');
    const antes = faixasDoPedido({ id: 'p1', honoreeName: 'Ana', audioFiles: ['https://cdn/antiga-1.mp3', 'https://cdn/antiga-2.mp3'] });
    const depois = faixasDoPedido({ id: 'p1', honoreeName: 'Ana', audioFiles: ['https://cdn/pagode-1.mp3', 'https://cdn/pagode-2.mp3'] });
    expect(antes[0].versao).toBeTruthy();
    expect(urlDaFaixa(antes[0])).not.toBe(urlDaFaixa(depois[0]));
    expect(urlDaFaixa(depois[1], { baixar: true })).toMatch(/faixa=1&v=2-[a-z0-9]+&download=/);
  });
});

describe('o que o cliente pediu no ajuste (botão ⓘ, 06/12/2026)', () => {
  it('o histórico de versões leva o ritmo e o texto do pedido de letra', async () => {
    const { historicoDeVersoes } = await import('@/lib/atendimentoApp');
    const h = historicoDeVersoes({
      ajustesAplicados: [
        { txid: 'T1', tipo: 'ritmo', estilo: 'pagode', clima: 'animado', pagoEm: '2026-12-05T19:20:00Z', ok: true },
        { txid: 'T2', tipo: 'letra', instrucao: 'trocar o nome do neto para Davi', pagoEm: '2026-12-06T19:38:00Z', ok: true },
      ],
    });
    expect(h.pedidos[0]).toMatchObject({ txid: 'T2', tipo: 'letra', instrucao: 'trocar o nome do neto para Davi' });
    expect(h.pedidos[1]).toMatchObject({ txid: 'T1', estilo: 'pagode', clima: 'animado', instrucao: null });
  });

  it('ajuste antigo: pega só o que o cliente escreveu nas horas antes de pagar', async () => {
    const { pedidoDoClienteNaConversa } = await import('@/lib/atendimentoApp');
    const conversas = [{
      mensagens: [
        { de: 'eu', tipo: 'texto', texto: 'conversa de ontem', em: '2026-12-05T10:00:00Z' },
        { de: 'bot', tipo: 'texto', texto: 'O que quer mudar na letra?', em: '2026-12-06T19:30:00Z' },
        { de: 'eu', tipo: 'texto', texto: 'colocar o nome da vó Reni no refrão', em: '2026-12-06T19:31:00Z' },
        { de: 'eu', tipo: 'imagem', nome: 'comprovante', em: '2026-12-06T19:37:00Z' },
        { de: 'eu', tipo: 'texto', texto: 'depois de pagar', em: '2026-12-06T20:30:00Z' },
      ],
    }];
    expect(pedidoDoClienteNaConversa(conversas, '2026-12-06T19:38:00Z')).toEqual([
      { texto: 'colocar o nome da vó Reni no refrão', em: '2026-12-06T19:31:00Z' },
    ]);
    expect(pedidoDoClienteNaConversa(conversas, null)).toEqual([]);
  });
});

describe('busca com a mensagem do cliente colada inteira', () => {
  it('acha só o número do pedido', async () => {
    const { classificarBusca: classificar } = await import('@/lib/atendimentoApp');
    expect(classificar('Olá! Vim do chat de suporte do site. Pedido NS-MXQZWKY9-2119-2026'))
      .toMatchObject({ tipo: 'pedido', valor: 'NS-MXQZWKY9-2119-2026' });
    expect(classificar('oi, meu pedido é ns-mxqzwky9-2119-2026, não consigo baixar'))
      .toMatchObject({ tipo: 'pedido', valor: 'NS-MXQZWKY9-2119-2026' });
  });
  it('sem número de pedido no texto, continua buscando como antes', async () => {
    const { classificarBusca: classificar } = await import('@/lib/atendimentoApp');
    expect(classificar('Maria Silva')).toMatchObject({ tipo: 'nome', valor: 'Maria Silva' });
  });
});

describe('pedidos do mesmo número (comprovante de outra música)', () => {
  const p = (id, extra = {}) => ({ id, orderNumber: `NS-${id}`, honoreeName: id, createdAt: '2026-12-19T10:00:00Z', paymentStatus: 'AGUARDANDO_PAGAMENTO', audioFiles: ['x'], ...extra });

  it('separa pagos e não pagos e avisa quando o buscado não está pago', async () => {
    const { pedidosDoNumero } = await import('@/lib/atendimentoApp');
    const r = pedidosDoNumero([
      p('a', { paymentStatus: 'PAGAMENTO_APROVADO', paidAt: '2026-12-19T09:00:00Z' }),
      p('b'),
      p('c', { paymentStatus: 'PAGO' }),
      p('bonus', { parentOrderId: 'a' }),
    ], 'b');
    expect(r.total).toBe(3);
    expect(r.pagos.map((x) => x.id).sort()).toEqual(['a', 'c']);
    expect(r.naoPagos.map((x) => x.id)).toEqual(['b']);
    expect(r.naoPagos[0].buscado).toBe(true);
    expect(r.alerta).toBe(true);
  });

  it('sem alerta quando o buscado já está pago', async () => {
    const { pedidosDoNumero } = await import('@/lib/atendimentoApp');
    expect(pedidosDoNumero([p('a', { paymentStatus: 'PAGO' }), p('b')], 'a').alerta).toBe(false);
  });

  it('usa os 8 últimos dígitos do telefone', async () => {
    const { finalDoTelefone } = await import('@/lib/atendimentoApp');
    expect(finalDoTelefone('(16) 98805-7199')).toBe('88057199');
    expect(finalDoTelefone('123')).toBe('');
  });
});
