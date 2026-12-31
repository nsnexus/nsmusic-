import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// As ferramentas do atendente de WhatsApp tocam nas duas coisas que não podem dar errado: dinheiro
// (liberar pedido) e crédito da Kie.ai (regerar música). O que estes testes fixam é justamente o
// que NÃO pode acontecer — liberar por alegação do cliente, e regerar sem limite.

const getChargeStatusMock = vi.fn();
const applyPaymentApprovalMock = vi.fn();
const requestSunoGenerationMock = vi.fn();
const requestSunoCoverMock = vi.fn();
const updateOrderMock = vi.fn();
const getOrderMock = vi.fn(async (id) => ({ id, musicStyle: 'sertanejo', lyrics: '[Verse]\nalgo' }));

vi.mock('@/lib/supabaseDb', () => ({
  getOrder: (...a) => getOrderMock(...a),
  updateOrder: (...a) => updateOrderMock(...a),
}));
vi.mock('@/lib/efi', () => ({ getChargeStatus: (...a) => getChargeStatusMock(...a) }));
vi.mock('@/lib/payments', () => ({ applyPaymentApproval: (...a) => applyPaymentApprovalMock(...a) }));
vi.mock('@/lib/orderLookup', () => ({ findRecentOrderByPhone: async () => null }));
const runTextCompletionMock = vi.fn();

vi.mock('@/lib/gemini.js', () => ({
  runTextCompletion: (...a) => runTextCompletionMock(...a),
}));
vi.mock('@/lib/suno.js', () => ({ requestSunoGeneration: (...a) => requestSunoGenerationMock(...a), requestSunoCover: (...a) => requestSunoCoverMock(...a) }));
vi.mock('@/lib/sunoPayload.js', async (orig) => ({ ...(await orig()), buildSunoPayload: (o) => ({ prompt: 'p', tags: `tags:${o.musicStyle}` }) }));

const { conferirPagamento, regerarMusica, montarLinksDaMusica, MAX_REGERACOES_PELO_BOT } = await import('@/lib/agentTools');

beforeEach(() => {
  getChargeStatusMock.mockReset();
  applyPaymentApprovalMock.mockReset();
  requestSunoGenerationMock.mockReset();
  requestSunoCoverMock.mockReset();
  updateOrderMock.mockReset();
  runTextCompletionMock.mockReset();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('conferirPagamento', () => {
  const pedido = { id: 'ped1', paymentIntentId: 'TXID123', paymentStatus: 'AGUARDANDO_PAGAMENTO' };

  it('NÃO libera nada quando a Efí diz que não está pago', async () => {
    getChargeStatusMock.mockResolvedValue({ status: 'ATIVA' });

    const r = await conferirPagamento(pedido, {});

    expect(r.estado).toBe('ainda_nao_pago');
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('libera pelo valor CONFIRMADO na Efí, nunca pelo que o cliente disse', async () => {
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '16.89' } });
    applyPaymentApprovalMock.mockResolvedValue({ applied: true });

    const r = await conferirPagamento(pedido, {});

    expect(r.estado).toBe('liberado_agora');
    expect(applyPaymentApprovalMock).toHaveBeenCalledWith('ped1', 'TXID123', { status: 'approved', transaction_amount: 16.89 }, {});
  });

  it('pedido sem cobrança gerada não vira liberação', async () => {
    const r = await conferirPagamento({ id: 'ped2', paymentStatus: 'AGUARDANDO_PAGAMENTO' }, {});
    expect(r.estado).toBe('sem_cobranca');
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('Efí fora do ar não libera por engano', async () => {
    getChargeStatusMock.mockRejectedValue(new Error('timeout'));
    const r = await conferirPagamento(pedido, {});
    expect(r.ok).toBe(false);
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('pedido já pago devolve o link sem consultar de novo', async () => {
    const r = await conferirPagamento({ id: 'ped3', paymentStatus: 'PAGAMENTO_APROVADO' }, {});
    expect(r.estado).toBe('ja_estava_pago');
    expect(getChargeStatusMock).not.toHaveBeenCalled();
  });
});

describe('conferirPagamento no cartão (31/12/2026)', () => {
  const env = { STRIPE_SECRET_KEY: 'sk_teste' };
  const pi = (extra = {}) => ({ id: 'pi_1', object: 'payment_intent', status: 'succeeded', currency: 'brl', amount_received: 1690, metadata: { canal: 'site', orderId: 'ped1', sku: 'combo' }, ...extra });
  const stripeDiz = (corpo, ok = true) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(corpo), { status: ok ? 200 : 500 }));
  const pedido = { id: 'ped1', paymentIntentId: 'pi_1', paymentStatus: 'AGUARDANDO_PAGAMENTO' };

  it('cartão aprovado na Stripe libera, sem perguntar para a Efí', async () => {
    stripeDiz(pi());
    applyPaymentApprovalMock.mockResolvedValue({ applied: true });
    expect((await conferirPagamento(pedido, env)).estado).toBe('liberado_agora');
    expect(applyPaymentApprovalMock).toHaveBeenCalledWith('ped1', 'pi_1', expect.objectContaining({ status: 'approved', transaction_amount: 16.9, gateway: 'stripe', sku: 'combo' }), env);
    expect(getChargeStatusMock).not.toHaveBeenCalled();
  });

  it('cobrança de OUTRO pedido nunca libera este', async () => {
    stripeDiz(pi({ metadata: { canal: 'site', orderId: 'outro', sku: 'combo' } }));
    expect((await conferirPagamento(pedido, env)).estado).toBe('ainda_nao_pago');
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('extra pago no cartão não vira música liberada', async () => {
    stripeDiz(pi({ metadata: { canal: 'site', orderId: 'ped1', sku: 'video_addon' } }));
    expect((await conferirPagamento(pedido, env)).estado).toBe('ainda_nao_pago');
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('cartão recusado: conta a situação e não libera', async () => {
    stripeDiz(pi({ status: 'requires_payment_method', last_payment_error: { code: 'card_declined' } }));
    expect(await conferirPagamento(pedido, env)).toMatchObject({ ok: true, estado: 'ainda_nao_pago', cartao: 'recusado' });
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('Stripe fora do ar não vira "não pagou", mesmo com um Pix em aberto', async () => {
    stripeDiz({ error: { message: 'x' } }, false);
    getChargeStatusMock.mockResolvedValue({ status: 'ATIVA' });
    const r = await conferirPagamento({ ...pedido, previousPaymentIntentIds: ['TXID1'] }, env);
    expect(r).toMatchObject({ ok: false, motivo: 'consulta_indisponivel' });
  });

  it('abriu o cartão depois de pagar o Pix: ainda acha o Pix', async () => {
    stripeDiz(pi({ status: 'requires_payment_method' }));
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });
    applyPaymentApprovalMock.mockResolvedValue({ applied: true });
    const r = await conferirPagamento({ ...pedido, paymentIntentSkuByTxid: { pi_1: 'combo', TXPIX: 'audio_only', TXVIDEO: 'video_addon' } }, env);
    expect(r.estado).toBe('liberado_agora');
    expect(getChargeStatusMock).toHaveBeenCalledTimes(1);
    expect(applyPaymentApprovalMock).toHaveBeenCalledWith('ped1', 'TXPIX', expect.anything(), env);
  });

  it('pago mas sem conseguir gravar: não diz que não pagou', async () => {
    stripeDiz(pi());
    applyPaymentApprovalMock.mockResolvedValue({ applied: false, reason: 'erro' });
    expect((await conferirPagamento(pedido, env)).ok).toBe(false);
  });
});

describe('regerarMusica', () => {
  it('gera e conta a regeração', async () => {
    requestSunoGenerationMock.mockResolvedValue({ ok: true, taskId: 't1' });

    const r = await regerarMusica({ id: 'ped1', regeracoesPeloBot: 0 }, { novoEstilo: 'pagode' }, {});

    expect(r.ok).toBe(true);
    expect(requestSunoGenerationMock).toHaveBeenCalled();
    const gravou = updateOrderMock.mock.calls.some(([, dados]) => dados.regeracoesPeloBot === 1);
    expect(gravou).toBe(true);
  });

  it('mudança de estilo: grava o nome do catálogo e troca o sunoPrompt guardado (o robô local lê ele primeiro)', async () => {
    requestSunoGenerationMock.mockResolvedValue({ ok: true, taskId: 't2' });
    getOrderMock.mockResolvedValueOnce({ id: 'ped2', musicStyle: 'Sertanejo', sunoPrompt: 'sertanejo antigo', lyrics: 'x' });

    const r = await regerarMusica({ id: 'ped2', regeracoesPeloBot: 0 }, { novoEstilo: 'reggae', pago: true }, {});

    expect(r.estilo).toBe('Reggae');
    const gravacoes = updateOrderMock.mock.calls.map(([, d]) => d);
    expect(gravacoes).toContainEqual(expect.objectContaining({ musicStyle: 'Reggae' }));
    expect(gravacoes).toContainEqual(expect.objectContaining({ sunoPrompt: 'tags:Reggae' }));
    expect(requestSunoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({ tags: 'tags:Reggae' }), {});
    // O sunoPrompt novo é gravado ANTES de pedir a geração (o robô lê o pedido logo em seguida).
    const ordemPrompt = updateOrderMock.mock.invocationCallOrder[gravacoes.findIndex((d) => d.sunoPrompt)];
    expect(ordemPrompt).toBeLessThan(requestSunoGenerationMock.mock.invocationCallOrder[0]);
  });

  it('estilo livre ("gospel mais emocionante"): traduz com IA para tags em inglês na Suno e mantém o texto amigável em musicStyle', async () => {
    requestSunoGenerationMock.mockResolvedValue({ ok: true, taskId: 't3' });
    runTextCompletionMock.mockResolvedValueOnce('brazilian gospel worship, soft piano building to soaring strings, slow emotional tempo, heartfelt female lead vocal');
    getOrderMock.mockResolvedValueOnce({ id: 'ped3', musicStyle: 'Sertanejo', voiceType: 'feminina', lyrics: 'x' });

    const r = await regerarMusica({ id: 'ped3', regeracoesPeloBot: 0 }, { novoEstilo: 'gospel mais emocionante', pago: true }, {});

    expect(r.ok).toBe(true);
    expect(r.estilo).toBe('gospel mais emocionante');
    expect(runTextCompletionMock).toHaveBeenCalledTimes(1);
    const esperado = 'brazilian gospel worship, soft piano building to soaring strings, slow emotional tempo, heartfelt female lead vocal, brazilian portuguese lyrics, studio quality';
    const gravacoes = updateOrderMock.mock.calls.map(([, d]) => d);
    expect(gravacoes).toContainEqual(expect.objectContaining({ musicStyle: 'gospel mais emocionante' }));
    expect(gravacoes).toContainEqual(expect.objectContaining({ sunoPrompt: esperado }));
    expect(requestSunoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({ tags: esperado }), {});
  });

  it('só a voz muda: mantém as tags da música e troca quem canta', async () => {
    requestSunoGenerationMock.mockResolvedValue({ ok: true, taskId: 't4' });
    getOrderMock.mockResolvedValueOnce({ id: 'ped4', musicStyle: 'Forró', voiceType: 'dueto', lyrics: 'x', sunoPrompt: 'forró, accordion, duet male and female vocalists, alternating verses, harmonized chorus, brazilian portuguese lyrics' });
    const r = await regerarMusica({ id: 'ped4' }, { novaVoz: 'feminina', pago: true }, {});
    expect(r.ok).toBe(true);
    const { tags } = requestSunoGenerationMock.mock.calls.at(-1)[0];
    expect(tags).toBe('forró, accordion, female lead vocal, woman singing, brazilian portuguese lyrics');
    const gravacoes = updateOrderMock.mock.calls.map(([, d]) => d);
    expect(gravacoes).toContainEqual(expect.objectContaining({ voiceType: 'feminina' }));
    expect(gravacoes).toContainEqual(expect.objectContaining({ sunoPrompt: tags }));
  });

  it('recusa depois do limite — cada geração custa crédito e acontece antes de pagar', async () => {
    const r = await regerarMusica({ id: 'ped1', regeracoesPeloBot: MAX_REGERACOES_PELO_BOT }, { novoEstilo: 'rock' }, {});

    expect(r.ok).toBe(false);
    expect(r.motivo).toBe('limite_de_regeracoes');
    expect(requestSunoGenerationMock).not.toHaveBeenCalled();
  });
});

describe('montarLinksDaMusica', () => {
  it('avisa quando ainda não há música, sem inventar link de download', () => {
    const r = montarLinksDaMusica({ id: 'ped1', audioFiles: [] });
    expect(r.temMusica).toBe(false);
    expect(r.downloads).toBeUndefined();
  });

  it('monta um download por faixa', () => {
    const r = montarLinksDaMusica({ id: 'ped1', honoreeName: 'Maria', audioFiles: ['https://cdn/a.mp3', 'https://cdn/b.mp3'] });
    expect(r.temMusica).toBe(true);
    expect(r.downloads).toHaveLength(2);
  });
});

describe('regerarMusica mantendo a batida (ajuste de letra)', () => {
  it('regrava em cima do áudio atual (cover) e não gera do zero', async () => {
    requestSunoCoverMock.mockResolvedValue({ ok: true, taskId: 'cov1', cover: true });
    const p = { id: 'pc1', lyrics: '[Verse]\nletra nova', musicStyle: 'Sertanejo', audioFiles: ['https://r2.x/1.mp3', 'https://r2.x/2.mp3'] };
    getOrderMock.mockResolvedValueOnce(p);
    const r = await regerarMusica(p, { pago: true, manterBatida: true }, {});
    expect(r.ok).toBe(true);
    expect(requestSunoCoverMock).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'pc1', uploadUrl: 'https://r2.x/1.mp3' }), {});
    expect(requestSunoGenerationMock).not.toHaveBeenCalled();
  });

  it('se o cover falhar, gera do zero', async () => {
    requestSunoCoverMock.mockResolvedValue({ ok: false, error: 'cover_recusado' });
    requestSunoGenerationMock.mockResolvedValue({ ok: true, taskId: 'g1' });
    getOrderMock.mockResolvedValueOnce({ id: 'pc2', lyrics: 'x', audioFiles: ['https://r2.x/1.mp3'] });
    const r = await regerarMusica({ id: 'pc2', lyrics: 'x', audioFiles: ['https://r2.x/1.mp3'] }, { pago: true, manterBatida: true }, {});
    expect(requestSunoCoverMock).toHaveBeenCalled();
    expect(r.ok).toBe(true);
    expect(requestSunoGenerationMock).toHaveBeenCalled();
  });

  it('voz clonada não usa cover', async () => {
    requestSunoGenerationMock.mockResolvedValue({ ok: true, taskId: 'g2' });
    getOrderMock.mockResolvedValueOnce({ id: 'pc3', lyrics: 'x', isCustomVoice: true, audioFiles: ['https://r2.x/1.mp3'] });
    await regerarMusica({ id: 'pc3', lyrics: 'x', isCustomVoice: true, audioFiles: ['https://r2.x/1.mp3'] }, { pago: true, manterBatida: true }, {});
    expect(requestSunoCoverMock).not.toHaveBeenCalled();
  });
});
