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
        eq: (col, v) => { c.filtros.push(['eq', col, v]); return q; },
        or: (f) => { c.filtros.push(['or', f]); return q; },
        order: () => q,
        gte: (col, v) => { c.filtros.push(['gte', col, v]); return q; },
        lte: (col, v) => { c.filtros.push(['lte', col, v]); return q; },
        limit: () => q,
        then: (resolve) => resolve({ data: respostas.shift() || [], error: null }),
      };
      return q;
    },
  }),
}));
vi.mock('@/lib/supabaseDb', () => ({ getOrder: async () => pedidoMock }));
let pixMock = null;
let cobMock = null;
vi.mock('@/lib/efi', () => ({
  consultarPixPorE2e: async () => { if (pixMock instanceof Error) throw pixMock; return pixMock; },
  getChargeStatus: async () => cobMock,
  pedidoDaDescricaoDaCobranca: (t) => (String(t || '').match(/Pedido NS Music\s+(\S+)/) || [])[1] || '',
}));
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

describe('busca pelo ID do Pix (MED)', () => {
  const e2e = 'E228964312026120400206IUef3617b6';
  it('acha o pedido pela cobrança que recebeu o Pix', async () => {
    pixMock = { e2e, txid: 'TXIDABCDEFGHIJKLMNOPQRSTUVWX', valor: 9.99, horario: '2026-12-04T00:20:00Z', pagadorNome: 'LARA', devolvido: 0 };
    respostas = [
      [{ order_id: 'ped-lara' }], // order_payment_intents
      [{ id: 'ped-lara', order_number: 'NS-L', customer_name: 'Lara', payment_status: 'PAGO', audio_files: ['a'], created_at: '2026-12-04T00:10:00Z' }],
      [],
    ];
    const json = await (await pedir(e2e)).json();
    expect(json.tipo).toBe('pix');
    expect(json.pix.valor).toBe(9.99);
    expect(consultas[1].filtros).toContainEqual(['eq', 'id', 'ped-lara']);
    expect(json.resultados[0].numero).toBe('NS-L');
  });

  it('Pix que a Efí não conhece: mostra os pedidos pagos na hora do Pix', async () => {
    pixMock = null;
    respostas = [[{ id: 'ped-lara', order_number: 'NS-L', customer_name: 'Lara', payment_status: 'PAGO', paid_at: '2026-12-04T00:21:00Z' }], []];
    const json = await (await pedir(e2e)).json();
    expect(consultas[0].filtros).toContainEqual(['gte', 'paid_at', '2026-12-04T00:15:00.000Z']);
    expect(consultas[0].filtros).toContainEqual(['lte', 'paid_at', '2026-12-04T01:00:00.000Z']);
    expect(json.resultados[0].numero).toBe('NS-L');
    expect(json.aviso).toMatch(/não achou/);
    expect(json.aviso).toMatch(/03\/12.*21:20/);
  });

  it('Efí fora do ar: não falha, cai na busca pela hora do Pix', async () => {
    pixMock = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    respostas = [[], []];
    const res = await pedir(e2e);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.resultados).toEqual([]);
    expect(json.aviso).toMatch(/não respondeu/);
  });

  it('erro inesperado vira { error } em JSON, nunca página de erro', async () => {
    pixMock = null;
    respostas = [];
    consultas = null; // derruba o mock do banco
    const res = await pedir(e2e);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBeTruthy();
  });

  it('sem registro da cobrança: usa a descrição da cobrança na Efí', async () => {
    pixMock = { e2e, txid: 'TXIDABCDEFGHIJKLMNOPQRSTUVWX', valor: 16.9, horario: '', pagadorNome: '', devolvido: 0 };
    cobMock = { solicitacaoPagador: 'Pedido NS Music ped-antigo' };
    respostas = [[], [], [{ id: 'ped-antigo', payment_status: 'PAGO' }], []];
    const json = await (await pedir(e2e)).json();
    expect(json.resultados[0].id).toBe('ped-antigo');
  });
});
