import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Ajuste pago pelo chat de suporte: a aprovação só executa o que o servidor gravou como
// pendente, uma única vez, e nunca mexe em paymentStatus.

let store;

vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(async (id) => (store[id] ? { id, ...store[id] } : null)),
  updateOrder: vi.fn(async (id, data) => {
    store[id] = { ...(store[id] || {}), ...data };
    return { success: true };
  }),
}));

const { aplicarAjustePago, limparEstilo } = await import('@/lib/ajustePago');
const { applyPaymentApproval } = await import('@/lib/payments');

function deps(overrides = {}) {
  return {
    regerarMusica: vi.fn(async () => ({ ok: true, taskId: 'task-1' })),
    reservarExecucao: vi.fn(async () => true),
    avisarDono: vi.fn(async () => {}),
    avisarCliente: vi.fn(async () => {}),
    ...overrides,
  };
}

beforeEach(() => {
  store = {};
});

describe('aplicarAjustePago', () => {
  it('troca de ritmo pago: regera com o estilo gravado no pedido e tira o pendente', async () => {
    store.p1 = {
      paymentStatus: 'PAGAMENTO_APROVADO',
      ajustesPendentes: { TX1: { tipo: 'ritmo', estilo: 'Pagode' } },
    };
    const d = deps();

    const r = await aplicarAjustePago({ id: 'p1', ...store.p1 }, 'TX1', { transaction_amount: 1 }, {}, d);

    expect(r.applied).toBe(true);
    expect(d.regerarMusica).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), { novoEstilo: 'Pagode', novoClima: null, pago: true, manterBatida: false }, {});
    expect(store.p1.ajustesPendentes).toEqual({});
    expect(store.p1.ajustePaymentIds).toEqual(['TX1']);
    expect(store.p1.paymentStatus).toBe('PAGAMENTO_APROVADO');
    expect(d.avisarDono).not.toHaveBeenCalled();
  });

  it('letra paga: grava a letra aprovada antes de regerar', async () => {
    const letra = '[Verse]\n'.padEnd(80, 'la ');
    store.p2 = { paymentStatus: 'PAGO', lyrics: 'antiga', ajustesPendentes: { TX2: { tipo: 'letra', letra, instrucao: 'trocar o nome do neto' } } };
    const d = deps();

    await aplicarAjustePago({ id: 'p2', ...store.p2 }, 'TX2', { transaction_amount: 1 }, {}, d);

    expect(store.p2.lyrics).toBe(letra);
    expect(d.regerarMusica.mock.calls[0][0].lyrics).toBe(letra);
    expect(d.regerarMusica.mock.calls[0][1]).toEqual({ novoEstilo: null, novoClima: null, pago: true, manterBatida: true });
    // O app de atendimento mostra o que o cliente pediu (botão ⓘ).
    expect(store.p2.ajustesAplicados.at(-1).instrucao).toBe('trocar o nome do neto');
  });

  it('não executa duas vezes o mesmo txid', async () => {
    store.p3 = { ajustePaymentIds: ['TX3'], ajustesPendentes: {} };
    const d = deps();

    const r = await aplicarAjustePago({ id: 'p3', ...store.p3 }, 'tx3', { transaction_amount: 1 }, {}, d);

    expect(r).toMatchObject({ applied: false, reason: 'already_processed' });
    expect(d.regerarMusica).not.toHaveBeenCalled();
  });

  it('webhook e polling juntos: quem perde a reserva não regera', async () => {
    store.p4 = { ajustesPendentes: { TX4: { tipo: 'ritmo', estilo: 'Forró' } } };
    const d = deps({ reservarExecucao: vi.fn(async () => false) });

    const r = await aplicarAjustePago({ id: 'p4', ...store.p4 }, 'TX4', { transaction_amount: 1 }, {}, d);

    expect(r).toMatchObject({ applied: false, reason: 'already_processed' });
    expect(d.regerarMusica).not.toHaveBeenCalled();
  });

  it('novo ajuste de R$ 1,99 não libera com pagamento antigo de R$ 1,00', async () => {
    const pedido = { id: 'novo', ajustesPendentes: { TXNOVO: { tipo: 'ritmo', estilo: 'Pagode', valor: 1.99 } }, paymentIntentAmountByTxid: { TXNOVO: 1.99 } };
    const d = deps();
    expect(await aplicarAjustePago(pedido, 'TXNOVO', { transaction_amount: 1 }, {}, d)).toMatchObject({ applied: false, reason: 'valor_divergente' });
    expect(d.reservarExecucao).not.toHaveBeenCalled();
    expect((await aplicarAjustePago(pedido, 'TXNOVO', { transaction_amount: 1.99 }, {}, d)).applied).toBe(true);
  });

  it('valor abaixo do preço não aplica', async () => {
    store.p5 = { ajustesPendentes: { TX5: { tipo: 'ritmo', estilo: 'Rock' } } };
    const d = deps();

    const r = await aplicarAjustePago({ id: 'p5', ...store.p5 }, 'TX5', { transaction_amount: 0.5 }, {}, d);

    expect(r).toMatchObject({ applied: false, reason: 'valor_divergente' });
    expect(d.reservarExecucao).not.toHaveBeenCalled();
  });

  it('falha ao regerar avisa o dono e registra o pagamento', async () => {
    store.p6 = { ajustesPendentes: { TX6: { tipo: 'ritmo', estilo: 'Gospel' } } };
    const d = deps({ regerarMusica: vi.fn(async () => ({ ok: false, motivo: 'falha_na_geracao' })) });

    const r = await aplicarAjustePago({ id: 'p6', ...store.p6 }, 'TX6', { transaction_amount: 1 }, {}, d);

    expect(r.applied).toBe(true);
    expect(r.ajuste.ok).toBe(false);
    expect(store.p6.ajustePaymentIds).toEqual(['TX6']);
    expect(d.avisarDono).toHaveBeenCalledTimes(1);
  });
});

describe('applyPaymentApproval com SKU ajuste_musica', () => {
  it('não escreve paymentStatus nem paymentId do pedido', async () => {
    store.p7 = {
      paymentStatus: 'AGUARDANDO_PAGAMENTO',
      paymentIntentSkuByTxid: { TX7: 'ajuste_musica' },
      ajustePaymentIds: ['TX7'],
    };

    const r = await applyPaymentApproval('p7', 'TX7', { status: 'approved', transaction_amount: 1 });

    expect(r).toMatchObject({ applied: false, reason: 'already_processed', sku: 'ajuste_musica' });
    expect(store.p7.paymentStatus).toBe('AGUARDANDO_PAGAMENTO');
    expect(store.p7.paymentId).toBeUndefined();
  });
});

describe('limparEstilo', () => {
  it('corta símbolos e tamanho', () => {
    expect(limparEstilo('  <b>Sertanejo</b> universitário!!! ')).toBe('b Sertanejo /b universitário');
    expect(limparEstilo('Samba / Pagode')).toBe('Samba / Pagode');
    expect(limparEstilo('x'.repeat(100))).toHaveLength(40);
  });
});

describe('aviso ao cliente do ajuste pago (08/12/2026)', () => {
  it('ajuste gravando: avisa o cliente uma vez; falhou: só o dono', async () => {
    store.p9 = { paymentStatus: 'PAGO', customerPhone: '5511999999999', ajustesPendentes: { TX9: { tipo: 'ritmo', estilo: 'Forró' } } };
    const d = deps();
    await aplicarAjustePago({ id: 'p9', ...store.p9 }, 'TX9', { transaction_amount: 1 }, {}, d);
    expect(d.avisarCliente).toHaveBeenCalledTimes(1);
    expect(d.avisarDono).not.toHaveBeenCalled();

    store.p10 = { paymentStatus: 'PAGO', ajustesPendentes: { TX10: { tipo: 'ritmo', estilo: 'Forró' } } };
    const falha = deps({ regerarMusica: vi.fn(async () => ({ ok: false, motivo: 'erro' })) });
    await aplicarAjustePago({ id: 'p10', ...store.p10 }, 'TX10', { transaction_amount: 1 }, {}, falha);
    expect(falha.avisarCliente).not.toHaveBeenCalled();
    expect(falha.avisarDono).toHaveBeenCalledTimes(1);
  });

  it('pagamento repetido não manda a mensagem de novo', async () => {
    store.p11 = { paymentStatus: 'PAGO', ajustesPendentes: { TX11: { tipo: 'ritmo', estilo: 'Forró' } } };
    const d = deps({ reservarExecucao: vi.fn(async () => false) });
    await aplicarAjustePago({ id: 'p11', ...store.p11 }, 'TX11', { transaction_amount: 1 }, {}, d);
    expect(d.avisarCliente).not.toHaveBeenCalled();
  });

  it('a mensagem traz o link do pedido e o prazo', async () => {
    const { mensagemAjusteEmGravacao } = await import('@/lib/ajustePago');
    const m = mensagemAjusteEmGravacao({ customerName: 'Maria Souza' }, 'https://nsmusic.ia.br/entrega?orderId=abc');
    expect(m).toContain('Oi, Maria!');
    expect(m).toContain('5 minutinhos');
    expect(m).toContain('https://nsmusic.ia.br/entrega?orderId=abc');
    expect(mensagemAjusteEmGravacao({ customerName: '123.456' }, 'x')).toContain('Oi! ');
  });
});

const { ajustesParaConferir, conferirAjustesPendentes, AJUSTES_CONFERIDOS_DESDE } = await import('@/lib/ajustePago');

describe('conferirAjustesPendentes (Pix de ajuste pago depois da espera do chat — 09/12/2026)', () => {
  const AGORA = Date.parse(AJUSTES_CONFERIDOS_DESDE) + 60 * 60000;
  const atras = (min) => new Date(AGORA - min * 60000).toISOString();
  const TX_A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0001';
  const TX_B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0002';
  const TX_ANTIGO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0003';

  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(AGORA); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('confere só pendentes criados depois da correção e ainda não aplicados, mais novo primeiro', () => {
    const pedido = {
      ajustesPendentes: {
        [TX_A]: { tipo: 'ritmo', criadoEm: atras(30) },
        [TX_B]: { tipo: 'ritmo', criadoEm: atras(5) },
        [TX_ANTIGO]: { tipo: 'ritmo', criadoEm: atras(90) }, // antes da correção: o dono já refez à mão
      },
    };
    expect(ajustesParaConferir(pedido)).toEqual([TX_B, TX_A]);
    expect(ajustesParaConferir({ ...pedido, ajustePaymentIds: [TX_A, TX_B] })).toEqual([]);
  });

  it('aprova pelo caminho normal só o Pix que a Efí diz que foi pago', async () => {
    const pedido = { id: 'p9', ajustesPendentes: { [TX_A]: { tipo: 'ritmo', criadoEm: atras(1) }, [TX_B]: { tipo: 'ritmo', criadoEm: atras(2) } } };
    const getChargeStatus = vi.fn(async (txid) => (txid === TX_B ? { status: 'CONCLUIDA', valor: { original: '1.99' } } : { status: 'ATIVA' }));
    const applyPaymentApproval = vi.fn(async () => ({ applied: true }));
    const r = await conferirAjustesPendentes(pedido, {}, { getChargeStatus, applyPaymentApproval });
    expect(r.pagos).toEqual([TX_B]);
    expect(applyPaymentApproval).toHaveBeenCalledTimes(1);
    expect(applyPaymentApproval).toHaveBeenCalledWith('p9', TX_B, { status: 'approved', transaction_amount: 1.99 }, {});
  });

  it('falha da Efí não aprova nada e avisa que houve erro', async () => {
    const pedido = { id: 'p9', ajustesPendentes: { [TX_A]: { tipo: 'ritmo', criadoEm: atras(1) } } };
    const applyPaymentApproval = vi.fn();
    const r = await conferirAjustesPendentes(pedido, {}, { getChargeStatus: vi.fn(async () => { throw new Error('timeout'); }), applyPaymentApproval });
    expect(r).toMatchObject({ pagos: [], erro: true });
    expect(applyPaymentApproval).not.toHaveBeenCalled();
  });
});
