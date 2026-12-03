import { describe, it, expect, vi, beforeEach } from 'vitest';

let adminOk = true;
let consultas = [];
let respostas = [];
let pedidoMock = null;
let envioMock = vi.fn();

vi.mock('@/lib/auth', () => ({
  requireAdmin: async () => (adminOk ? { ok: true } : { ok: false, status: 401, error: 'Não autorizado.' }),
}));
vi.mock('@cloudflare/next-on-pages', () => ({ getRequestContext: () => ({ env: {} }) }));
vi.mock('@/lib/supabase-edge', () => ({
  getSupabaseEdge: () => ({
    from: () => {
      const c = { filtros: [] };
      consultas.push(c);
      const q = {
        select: () => q,
        is: () => q,
        neq: () => q,
        in: (col, v) => { c.filtros.push(['in', col, v]); return q; },
        or: (f) => { c.filtros.push(['or', f]); return q; },
        order: () => q,
        gte: (col, v) => { c.filtros.push(['gte', col, v]); return q; },
        limit: () => q,
        then: (resolve) => resolve({ data: respostas.shift() || [], error: null }),
      };
      return q;
    },
  }),
}));
vi.mock('@/lib/supabaseDb', () => ({ getOrder: async () => pedidoMock }));
vi.mock('@/lib/whatsappAdm', async (orig) => ({
  ...(await orig()),
  carregarAdm: async () => ({ evolution: { tipo: 'evolution' }, config: {} }),
  enviarMusicasPeloPainel: (...args) => envioMock(...args),
}));

const { GET } = await import('@/app/api/admin/atendimento/buscar/route');
const { POST } = await import('@/app/api/admin/atendimento/enviar/route');

beforeEach(() => {
  adminOk = true;
  consultas = [];
  respostas = [];
  pedidoMock = null;
  envioMock = vi.fn(async () => ({ enviados: 2, total: 2 }));
});

const pedir = (q) => GET(new Request(`https://x.test/api/admin/atendimento/buscar?q=${encodeURIComponent(q)}`));

describe('GET /api/admin/atendimento/buscar', () => {
  it('exige admin', async () => {
    adminOk = false;
    expect((await pedir('Ana')).status).toBe(401);
  });

  it('busca por telefone e devolve o cartão com o bônus', async () => {
    respostas = [
      [{ id: 'p1', order_number: 'NS-A', customer_phone: '(16) 98805-7199', honoree_name: 'Ana', payment_status: 'PAGO', audio_files: ['a', 'b'], created_at: '2026-12-01T00:00:00Z' }],
      [{ id: 'b1', order_number: 'NS-B', parent_order_id: 'p1', is_second: true, audio_files: ['c'] }],
    ];
    const res = await pedir('16 98805-7199');
    const json = await res.json();
    expect(json.tipo).toBe('telefone');
    expect(consultas[0].filtros[0][1]).toContain('customer_phone_digits.like.*88057199');
    expect(json.resultados).toHaveLength(1);
    expect(json.resultados[0].faixas).toHaveLength(2);
    expect(json.resultados[0].bonus).toHaveLength(1);
    // Bônus procurado só a partir da data do pedido mais antigo achado (não varre a tabela toda).
    expect(consultas[1].filtros).toContainEqual(['gte', 'created_at', '2026-12-01T00:00:00Z']);
  });

  it('sem termo traz os últimos pagos', async () => {
    await pedir('');
    expect(consultas[0].filtros[0]).toEqual(['in', 'payment_status', ['PAGO', 'PAGAMENTO_APROVADO']]);
  });

  it('termo curto não consulta o banco', async () => {
    const json = await (await pedir('1')).json();
    expect(json).toMatchObject({ tipo: 'curto', resultados: [] });
    expect(consultas).toHaveLength(0);
  });
});

const enviar = (body) => POST(new Request('https://x.test/api/admin/atendimento/enviar', { method: 'POST', body: JSON.stringify(body) }));

describe('POST /api/admin/atendimento/enviar', () => {
  it('manda para o celular do cliente com DDI', async () => {
    pedidoMock = { id: 'p1', orderNumber: 'NS-A', customerPhone: '(16) 98805-7199', paymentStatus: 'PAGO', audioFiles: ['a', 'b'] };
    const res = await enviar({ orderId: 'pedido1' });
    expect(res.status).toBe(200);
    expect(envioMock).toHaveBeenCalledWith(expect.anything(), '5516988057199', [pedidoMock]);
  });

  it('não manda pedido sem pagamento', async () => {
    pedidoMock = { id: 'p1', customerPhone: '(16) 98805-7199', paymentStatus: 'AGUARDANDO_PAGAMENTO', audioFiles: ['a'] };
    const res = await enviar({ orderId: 'pedido1' });
    expect(res.status).toBe(409);
    expect(envioMock).not.toHaveBeenCalled();
  });

  it('sem celular válido pede para usar o Compartilhar', async () => {
    pedidoMock = { id: 'p1', customerPhone: '', paymentStatus: 'PAGO', audioFiles: ['a'] };
    expect((await enviar({ orderId: 'pedido1' })).status).toBe(422);
  });

  it('valida o id', async () => {
    expect((await enviar({ orderId: 'a b' })).status).toBe(400);
  });
});
