import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Webhook da Efí: primeira barreira é o segredo na URL (?secret=), a segunda e mais importante é
// nunca confiar no valor do corpo — sempre reconsultar a cobrança na API antes de aprovar.


const applyPaymentApprovalMock = vi.fn().mockResolvedValue({ applied: true });
vi.mock('@/lib/payments', () => ({
  applyPaymentApproval: (...args) => applyPaymentApprovalMock(...args),
}));

const applyGatewayPaymentApprovalMock = vi.fn().mockResolvedValue({ applied: true, chargeData: { appId: 'metodo-21' } });
vi.mock('@/lib/gateway', () => ({
  applyGatewayPaymentApproval: (...args) => applyGatewayPaymentApprovalMock(...args),
}));

const getChargeStatusMock = vi.fn();
vi.mock('@/lib/efi', () => ({
  getChargeStatus: (...args) => getChargeStatusMock(...args),
}));

let ordersByPaymentIntentId;
let ordersByPreviousIntent;
vi.mock('@/lib/supabase-edge', () => ({
  getSupabaseEdge: vi.fn(() => ({
    from: (table) => {
      let filterMode = '';
      return {
        select: function () { return this; },
        gte: function () { return this; },
        eq: function () {
          filterMode = 'eq';
          return this;
        },
        contains: function () {
          filterMode = 'contains';
          return this;
        },
        limit: function () {
          if (table === 'order_payment_intents') {
            return Promise.resolve({ data: ordersByPaymentIntentId.map((id) => ({ order_id: id })), error: null });
          }
          const ids = filterMode === 'contains' ? ordersByPreviousIntent : ordersByPaymentIntentId;
          return Promise.resolve({ data: ids.map((id) => ({ id })), error: null });
        }
      };
    }
  }))
}));

const { POST } = await import('@/app/api/webhooks/efi/route');

function makeReq(url, body) {
  return {
    url,
    json: async () => body,
  };
}

beforeEach(() => {
  ordersByPaymentIntentId = ['order-1'];
  ordersByPreviousIntent = [];
  applyPaymentApprovalMock.mockClear();
  applyGatewayPaymentApprovalMock.mockReset().mockResolvedValue({ applied: false });
  getChargeStatusMock.mockReset();
  delete process.env.EFI_WEBHOOK_SECRET;
});

afterEach(() => {
  delete process.env.EFI_WEBHOOK_SECRET;
});

describe('POST /api/webhooks/efi', () => {
  it('ignora silenciosamente (200) quando o segredo da URL não confere', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=errado', { pix: [{ txid: 'TXID1' }] });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('aceita a notificação real da Efí, que acrescenta "/pix" ao fim da URL cadastrada (?secret=XXX/pix)', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=segredo-correto/pix', { pix: [{ txid: 'TXID1' }] });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(applyPaymentApprovalMock).toHaveBeenCalledTimes(1);
    expect(applyPaymentApprovalMock.mock.calls[0][0]).toBe('order-1');
  });

  it('continua rejeitando segredo errado mesmo com o sufixo "/pix"', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=errado/pix', { pix: [{ txid: 'TXID1' }] });
    await POST(req);

    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('rejeita silenciosamente (200) sem processar quando EFI_WEBHOOK_SECRET não está configurado (fail-closed)', async () => {
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi', { pix: [{ txid: 'TXID1' }] });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('rejeita o segredo hardcoded antigo quando não corresponde a EFI_WEBHOOK_SECRET', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'novo-segredo-rotacionado';
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=b921ab7e69f76c320217395be846d34a97194cddc907687d', { pix: [{ txid: 'TXID1' }] });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('aprova o pedido quando a cobrança confirmada na Efí está CONCLUIDA e o pedido é encontrado', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=segredo-correto', { pix: [{ txid: 'TXID1' }] });
    await POST(req);

    expect(applyPaymentApprovalMock).toHaveBeenCalledWith(
      'order-1',
      'TXID1',
      { status: 'approved', transaction_amount: 9.99 },
      expect.anything(), expect.anything()
    );
  });

  it('nunca confia no corpo do webhook: não aprova se a Efí não confirmar CONCLUIDA', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    getChargeStatusMock.mockResolvedValue({ status: 'ATIVA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=segredo-correto', { pix: [{ txid: 'TXID1' }] });
    await POST(req);

    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('não aprova quando nenhum pedido tem esse paymentIntentId', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    ordersByPaymentIntentId = [];
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=segredo-correto', { pix: [{ txid: 'TXID-ORFAO' }] });
    await POST(req);

    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  // Achado #4 da auditoria de fechamento (2026-08-02): se o cliente gerou uma nova cobrança
  // (trocou de pacote, ou comprou o add-on de vídeo depois) e depois paga a cobrança ANTIGA por
  // engano, o webhook precisa achar o pedido mesmo com paymentIntentId já apontando pra outro txid.
  it('encontra o pedido pelo histórico (previousPaymentIntentIds) quando o txid já foi substituído', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    ordersByPaymentIntentId = [];
    ordersByPreviousIntent = ['order-2'];
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=segredo-correto', { pix: [{ txid: 'TXID-ANTIGO' }] });
    await POST(req);

    expect(applyPaymentApprovalMock).toHaveBeenCalledWith(
      'order-2',
      'TXID-ANTIGO',
      { status: 'approved', transaction_amount: 9.99 },
      expect.anything(), expect.anything()
    );
  });

  it('responde 200 mesmo quando getChargeStatus lança erro (nunca propaga erro ao provedor)', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    getChargeStatusMock.mockRejectedValue(new Error('timeout'));

    const req = makeReq('https://x/api/webhooks/efi?secret=segredo-correto', { pix: [{ txid: 'TXID1' }] });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
  });

  it('redireciona para aprovação de cobrança de gateway quando não encontra o pedido em orders', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    ordersByPaymentIntentId = [];
    ordersByPreviousIntent = [];
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '49.90' } });
    applyGatewayPaymentApprovalMock.mockResolvedValue({ applied: true, chargeData: { appId: 'metodo-21' } });

    const req = makeReq('https://x/api/webhooks/efi?secret=segredo-correto', { pix: [{ txid: 'TXID-GATEWAY' }] });
    await POST(req);

    expect(applyPaymentApprovalMock).not.toHaveBeenCalled();
    expect(applyGatewayPaymentApprovalMock).toHaveBeenCalledWith(
      'TXID-GATEWAY',
      { status: 'approved', transaction_amount: 49.90 },
      expect.anything()
    );
  });

  it('pagou e o banco falhou ao gravar: tenta de novo até liberar', async () => {
    process.env.EFI_WEBHOOK_SECRET = 'segredo-correto';
    getChargeStatusMock.mockResolvedValue({ status: 'CONCLUIDA', valor: { original: '9.99' } });
    applyPaymentApprovalMock.mockResolvedValueOnce({ applied: false, reason: 'order_not_found' });
    const res = await POST(makeReq('https://x/api/webhooks/efi?secret=segredo-correto', { pix: [{ txid: 'TXID1' }] }));
    expect(res.status).toBe(200);
    expect(applyPaymentApprovalMock).toHaveBeenCalledTimes(2);
  });
});

