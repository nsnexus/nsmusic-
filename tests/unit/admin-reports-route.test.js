import { describe, it, expect, vi, beforeEach } from 'vitest';

// Cotação fixa: teste não depende do Banco Central.
vi.mock('@/lib/dolarCartao', async (original) => ({ ...(await original()), ptaxPorDia: async () => () => 5.6568 }));


let mockAdminOk = true;
let mockSupabaseOrdersData = [];
let mockVendasData = [];
let mockProducaoData = [];
let mockOrdersSummaryData = [];
let mockGteCalls = [];
let mockLteCalls = [];

vi.mock('@/lib/auth', () => ({
  requireAdmin: async () => mockAdminOk
    ? { ok: true, email: 'narcisofelizardo@gmail.com' }
    : { ok: false, status: 401, error: 'Unauthorized' }
}));

vi.mock('@cloudflare/next-on-pages', () => ({
  getRequestContext: () => ({ env: {} })
}));

vi.mock('@/lib/supabase-edge', () => ({
  getSupabaseEdge: vi.fn(() => ({
    from: (table) => ({
      select: function () { return this; },
      is: function () { return this; },
      neq: function () { return this; },
      gt: function () { return this; },
      lt: function () { return this; },
      gte: function (col, val) {
        mockGteCalls.push({ table, col, val });
        return this;
      },
      lte: function (col, val) {
        mockLteCalls.push({ table, col, val });
        return this;
      },
      or: function () { return this; },
      order: function () { return this; },
      limit: function () { return this; },
      offset: function () { return this; },
      then: function (resolve) {
        if (table === 'vendas_por_dia') {
          resolve({ data: mockVendasData, error: null });
        } else if (table === 'producao_por_dia') {
          resolve({ data: mockProducaoData, error: null });
        } else if (table === 'orders' && mockOrdersSummaryData.length > 0) {
          resolve({ data: mockOrdersSummaryData, error: null });
        } else {
          resolve({ data: mockSupabaseOrdersData, error: null });
        }
      }
    })
  }))
}));

const { GET } = await import('@/app/api/admin/reports/route');

beforeEach(() => {
  mockAdminOk = true;
  mockVendasData = [];
  mockProducaoData = [];
  mockOrdersSummaryData = [];
  mockGteCalls = [];
  mockLteCalls = [];
  mockSupabaseOrdersData = [
    {
      id: 'order-recent-1',
      order_number: 'NS-9999-2026',
      customer_phone: '11988887777',
      payment_status: 'PAGO',
      paid_at: '2026-10-01T09:00:00.000Z',
      created_at: '2026-10-01T08:50:00.000Z',
      has_video_access: false,
      has_carta_access: false,
      has_playback_access: false,
      has_retrospectiva_access: false,
      extras: {}
    }
  ];
});

describe('GET /api/admin/reports?tipo=pedidos_recentes', () => {
  it('rejeita requisições não autorizadas com 401', async () => {
    mockAdminOk = false;
    const req = new Request('http://localhost/api/admin/reports?tipo=pedidos_recentes&dias=8');
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it('retorna lista de pedidos recentes para o ritmo de vendas intradiário', async () => {
    const req = new Request('http://localhost/api/admin/reports?tipo=pedidos_recentes&dias=8');
    const res = await GET(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.dias).toBe(8);
    expect(json.total).toBe(1);
    expect(json.pedidos).toHaveLength(1);
    expect(json.pedidos[0].id).toBe('order-recent-1');
    expect(json.pedidos[0].orderNumber).toBe('NS-9999-2026');
    expect(json.pedidos[0].paymentStatus).toBe('PAGO');
  });
});

describe('GET /api/admin/reports?tipo=faturamento', () => {
  it('isola gastos de Kie.ai e reporta musicas geradas pelo robô local com economia', async () => {
    mockVendasData = [{ faturamento: 250, pedidos_pagos: 10 }];
    mockProducaoData = [{ geracoes: 10, pedidos_criados: 10 }];
    mockOrdersSummaryData = [
      { suno_provider: 'suno_local', suno_generation_count: 4 },
      { suno_provider: 'kie', suno_generation_count: 6 },
    ];

    const req = new Request('http://localhost/api/admin/reports?tipo=faturamento');
    const res = await GET(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.faturamentoTotal).toBe(250);
    expect(json.vendasCount).toBe(10);
    expect(json.geracoesTotal).toBe(10);
    expect(json.geracoesBot).toBe(4);
    expect(json.geracoesKie).toBe(6);
    expect(json.gastoKie).toBeCloseTo(1.99, 2);
    expect(json.gastoGeracao).toBeCloseTo(1.99, 2);
    expect(json.economiaBot).toBeCloseTo(1.33, 2);
  });

  it('aplica fuso horário de Brasília (-03:00) ao filtrar por dateFrom e dateTo', async () => {
    mockVendasData = [{ faturamento: 100, pedidos_pagos: 5 }];
    mockProducaoData = [{ geracoes: 5, pedidos_criados: 5 }];
    mockOrdersSummaryData = [{ suno_provider: 'kie', suno_generation_count: 5 }];

    const req = new Request('http://localhost/api/admin/reports?tipo=faturamento&dateFrom=2026-10-11&dateTo=2026-10-11');
    const res = await GET(req);
    expect(res.status).toBe(200);

    const orderGte = mockGteCalls.find(c => c.table === 'orders' && c.col === 'created_at');
    const orderLte = mockLteCalls.find(c => c.table === 'orders' && c.col === 'created_at');
    expect(orderGte?.val).toBe('2026-10-11T00:00:00-03:00');
    expect(orderLte?.val).toBe('2026-10-11T23:59:59.999-03:00');

    const vendasGte = mockGteCalls.find(c => c.table === 'vendas_por_dia' && c.col === 'dia');
    expect(vendasGte?.val).toBe('2026-10-11');
  });
});

describe('GET /api/admin/reports?tipo=pedidos_mes', () => {
  it('retorna os pedidos do mês mapeados com extras otimizados sem campos pesados', async () => {
    mockSupabaseOrdersData = [
      {
        id: 'ord-mes-1',
        order_number: 'NS-1234',
        customer_phone: '11999998888',
        payment_status: 'PAGO',
        paid_at: '2026-11-05T12:00:00.000Z',
        created_at: '2026-11-05T11:50:00.000Z',
        has_video_access: true,
        has_carta_access: false,
        has_playback_access: false,
        has_retrospectiva_access: false,
        has_karaoke_access: false,
        suno_generation_count: 2,
        suno_requested_at: '2026-11-05T11:51:00.000Z',
        suno_provider: 'kie',
        ready_template_sent: true,
        payment_whatsapp_sent: true,
        whatsapp_sent: true,
        extras: {
          paidAmount: 9.99,
          trafficSource: 'facebook',
          platform: 'meta',
          utmSource: 'fb_ads',
          videoAddonPaid: true,
          videoPaidAmount: 6.90,
          unwantedHeavyField: 'this should be filtered out from dashboard extras'
        }
      }
    ];

    const req = new Request('http://localhost/api/admin/reports?tipo=pedidos_mes&mes=2026-11');
    const res = await GET(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.mes).toBe('2026-11');
    expect(json.total).toBe(1);
    expect(json.pedidos).toHaveLength(1);

    const p = json.pedidos[0];
    expect(p.id).toBe('ord-mes-1');
    expect(p.paidAmount).toBe(9.99);
    expect(p.videoAddonPaid).toBe(true);
    expect(p.videoPaidAmount).toBe(6.90);
    expect(p.extras.trafficSource).toBe('facebook');
    expect(p.extras.platform).toBe('meta');
    expect(p.extras.unwantedHeavyField).toBeUndefined();
  });

  it('suporta consulta de dia específico via &dia=11', async () => {
    mockSupabaseOrdersData = [];
    const req = new Request('http://localhost/api/admin/reports?tipo=pedidos_mes&mes=2026-11&dia=11');
    const res = await GET(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.total).toBe(0);
    expect(json.pedidos).toEqual([]);
  });
});
