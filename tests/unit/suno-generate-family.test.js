import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  order: null,
  packages: [],
  generate: vi.fn(),
  updateOrder: vi.fn(),
  findBonus: vi.fn(),
}));

vi.mock('@/lib/suno', () => ({ requestSunoGeneration: state.generate }));
vi.mock('@/lib/supabaseDb', () => ({ updateOrder: state.updateOrder, getOrder: async (id) => state.pedidos?.[id] || null }));
vi.mock('@/lib/blocklist', () => ({ isContactBlocked: async () => ({ blocked: false }) }));
vi.mock('@/app/api/orders/create/route', () => ({ isBlockedByFreeLimit: async () => false }));
vi.mock('@/lib/orderLookup', async (importOriginal) => ({
  ...await importOriginal(),
  findOrderByIdOrNumber: async () => state.order,
}));
vi.mock('@/lib/bonusAutomatico', async (importOriginal) => ({
  ...await importOriginal(),
  encontrarBonusDisponivel: state.findBonus,
}));
vi.mock('@/lib/supabase-edge', () => ({
  getSupabaseEdge: () => ({
    from: () => {
      let rows = state.packages;
      const query = {
        select: () => query,
        in(column, values) {
          rows = rows.filter((row) => values.includes(row[column]));
          return query;
        },
        eq(column, value) {
          rows = rows.filter((row) => row[column] === value);
          return query;
        },
        is: () => query,
        filter: () => query,
        order: () => query,
        limit: () => query,
        then: (resolve) => resolve({ data: rows, error: null }),
      };
      return query;
    },
  }),
}));

const { POST } = await import('@/app/api/suno/generate/route');

function pacote(id, phone = '(11) 99999-1111') {
  return {
    id,
    customer_phone: phone,
    payment_status: 'PAGAMENTO_APROVADO',
    extras: { geracoesExtras: 10 },
  };
}

function request(familiaRef) {
  return new Request('https://nsmusic.test/api/suno/generate', {
    method: 'POST',
    body: JSON.stringify({ prompt: 'Letra de teste', tags: 'Sertanejo', orderId: 'musica', familiaRef }),
  });
}

beforeEach(() => {
  state.order = { id: 'musica', customerPhone: '5511999991111', paymentStatus: 'AGUARDANDO_PAGAMENTO' };
  state.packages = [pacote('outro'), pacote('escolhido')];
  vi.clearAllMocks();
  state.generate.mockResolvedValue({ ok: true, taskId: 'task' });
});

describe('Criação pelo Pacote Família', () => {
  it('usa o pacote selecionado mesmo com outro pacote disponível para o mesmo WhatsApp', async () => {
    const res = await POST(request('escolhido'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ taskId: 'task', geracaoExtra: true, geracoesExtrasRestantes: 9 });
    expect(state.updateOrder).toHaveBeenCalledWith('musica', expect.objectContaining({
      paymentStatus: 'PAGAMENTO_APROVADO',
      familiaOrderId: 'escolhido',
    }), {});
    expect(state.updateOrder).toHaveBeenCalledWith('escolhido', { geracoesExtrasPedidos: ['musica'] }, {});
    expect(state.findBonus).not.toHaveBeenCalled();
  });

  it('preserva o pacote associado ao pedido mesmo sem a referência no navegador', async () => {
    state.order.familiaRef = 'escolhido';
    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ geracaoExtra: true });
    expect(state.updateOrder).toHaveBeenCalledWith('escolhido', { geracoesExtrasPedidos: ['musica'] }, {});
  });

  it('pede o WhatsApp da compra quando ele diverge e não inicia música avulsa', async () => {
    state.packages[1] = pacote('escolhido', '(11) 99999-2222');
    const res = await POST(request('escolhido'));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('mesmo WhatsApp da compra');
    expect(state.updateOrder).not.toHaveBeenCalled();
    expect(state.generate).not.toHaveBeenCalled();
  });
});

describe('geração sem pedido (12/12/2026)', () => {
  const post = (body) => POST(new Request('https://nsmusic.test/api/suno/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));

  it('recusa gerar sem pedido: antes pulava as travas e a prévia não tinha como ser paga', async () => {
    state.generate.mockClear();
    const res = await post({ prompt: 'letra', tags: 'forró' });
    expect(res.status).toBe(400);
    expect(state.generate).not.toHaveBeenCalled();
  });

  it('recusa gerar para pedido que não existe', async () => {
    state.generate.mockClear();
    state.order = null;
    const res = await post({ prompt: 'letra', tags: 'forró', orderId: 'naoexiste123' });
    expect(res.status).toBe(404);
    expect(state.generate).not.toHaveBeenCalled();
  });
});

describe('link da bônus aberto duas vezes', () => {
  const bonus = { id: 'musica', customerPhone: '5511999991111', paymentStatus: 'PAGAMENTO_APROVADO', isSecondGeneration: true, parentOrderId: 'pai' };
  const pai = { id: 'pai', paymentStatus: 'PAGO', segundaGeracaoOrderId: 'outra' };

  it('a outra bônus já gravou: esta não grava', async () => {
    state.order = bonus;
    state.pedidos = { pai, outra: { id: 'outra', sunoTaskId: 't1' } };
    const res = await POST(request());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: 'bonus_usada' });
    expect(state.generate).not.toHaveBeenCalled();
  });

  it('a outra ficou abandonada: esta usa a vaga e grava', async () => {
    state.order = bonus;
    state.pedidos = { pai, outra: { id: 'outra' } };
    expect((await POST(request())).status).toBe(200);
    expect(state.updateOrder).toHaveBeenCalledWith('pai', expect.objectContaining({ segundaGeracaoOrderId: 'musica' }), {});
  });

  it('bônus que já gravou pode gravar de novo', async () => {
    state.order = { ...bonus, sunoTaskId: 'antiga' };
    state.pedidos = { pai: { ...pai, segundaGeracaoUsada: true }, outra: { id: 'outra', sunoTaskId: 't1' } };
    expect((await POST(request())).status).toBe(200);
  });
});
