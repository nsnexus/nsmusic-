import { describe, it, expect, vi, beforeEach } from 'vitest';
import { criarFakePostgrest, linhaPedido } from '../helpers/fakePostgrest.js';

let dbOrders = [];
let isBlockedContact = false;
let pacotes = [];

vi.mock('@/lib/blocklist', () => ({
  isContactBlocked: vi.fn(async () => ({ blocked: isBlockedContact, reason: isBlockedContact ? 'manual_block' : null })),
}));

vi.mock('@/lib/supabase-edge', async () => {
  const real = await vi.importActual('@/lib/supabase-edge');
  return { ...real, getSupabaseEdge: vi.fn(() => new real.NativeSupabaseClient('https://db.test', 'chave-teste')) };
});

// Saldo do Pacote Família: a busca real está coberta em geracoesExtras; aqui só a decisão da rota.
vi.mock('@/lib/geracoesExtras', () => ({
  encontrarPacoteComSaldo: vi.fn(async (_phone, _env, { familiaRef = null } = {}) => {
    const achado = pacotes.find((p) => (p.extras?.geracoesExtras || 0) > 0 && (!familiaRef || p.id === familiaRef));
    return achado ? { pacote: achado, idsValidos: [] } : null;
  }),
}));

vi.mock('@cloudflare/next-on-pages', () => ({
  getRequestContext: () => ({ env: {} }),
}));

const { GET } = await import('@/app/api/orders/check-limit/route');

beforeEach(() => {
  dbOrders = [];
  vi.stubGlobal('fetch', criarFakePostgrest(() => dbOrders.map((o, i) => linhaPedido({
    n: o.orderNumber ?? i,
    phone: o.phone || '(14) 99879-8883',
    pago: ['PAGO', 'PAGAMENTO_APROVADO'].includes(o.paymentStatus),
  }))));
  isBlockedContact = false;
  pacotes = [];
});

describe('GET /api/orders/check-limit', () => {
  it('retorna não-bloqueado com cota inicial quando não há telefone nem e-mail', async () => {
    const req = new Request('https://nsmusic.com.br/api/orders/check-limit');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.isBlocked).toBe(false);
    expect(data.cota).toBe(5);
    expect(data.restantes).toBe(5);
  });

  it('retorna manualBlock: true se o contato estiver na blacklist', async () => {
    isBlockedContact = true;
    const req = new Request('https://nsmusic.com.br/api/orders/check-limit?phone=11999999999');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.isBlocked).toBe(true);
    expect(data.manualBlock).toBe(true);
  });

  it('não bloqueia usuário com 5 pedidos onde 3 foram pagos (cota de 20)', async () => {
    dbOrders = [
      { orderNumber: '1', paymentStatus: 'PAGAMENTO_APROVADO' },
      { orderNumber: '2', paymentStatus: 'PAGAMENTO_APROVADO' },
      { orderNumber: '3', paymentStatus: 'PAGAMENTO_APROVADO' },
      { orderNumber: '4', paymentStatus: 'AGUARDANDO_PAGAMENTO' },
      { orderNumber: '5', paymentStatus: 'AGUARDANDO_PAGAMENTO' },
    ];
    const req = new Request('https://nsmusic.com.br/api/orders/check-limit?phone=(14)%2099879-8883');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.isBlocked).toBe(false);
    expect(data.totalCount).toBe(5);
    expect(data.pagos).toBe(3);
    expect(data.cota).toBe(20);
    expect(data.restantes).toBe(15);
  });

  it('bloqueia automaticamente usuário com 5 pedidos gratuitos sem pagamento (cota esgotada)', async () => {
    dbOrders = Array.from({ length: 5 }, (_, i) => ({
      orderNumber: `free-${i}`,
      phone: '(11) 98888-7777',
      paymentStatus: 'AGUARDANDO_PAGAMENTO'
    }));
    const req = new Request('https://nsmusic.com.br/api/orders/check-limit?phone=11988887777');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.isBlocked).toBe(true);
    expect(data.totalCount).toBe(5);
    expect(data.pagos).toBe(0);
    expect(data.restantes).toBe(0);
    expect(data.reason).toBe('cota_excedida');
    expect(data.manualBlock).toBe(false);
  });

  it('permite avançar com a cota comum esgotada se o cliente tem saldo no Pacote Família', async () => {
    pacotes = [{ id: 'familia', payment_status: 'PAGAMENTO_APROVADO', extras: { geracoesExtras: 10 } }];
    // Cota comum esgotada (5 sem pagar) — o pacote, pago, fica fora desta conta no teste.
    dbOrders = Array.from({ length: 5 }, (_, i) => ({ orderNumber: `free-${i}`, phone: '(11) 98888-7777' }));

    const req = new Request('https://nsmusic.com.br/api/orders/check-limit?phone=11988887777');
    const data = await (await GET(req)).json();
    expect(data).toMatchObject({ isBlocked: false, restantes: 0, reason: null });

    isBlockedContact = true;
    const blocked = await (await GET(req)).json();
    expect(blocked).toMatchObject({ isBlocked: true, manualBlock: true, reason: 'manual_block' });
  });

  it('interrompe a criação pelo Pacote Família antes da letra quando o pacote informado não é encontrado', async () => {
    pacotes = [{ id: 'outro', payment_status: 'PAGAMENTO_APROVADO', extras: { geracoesExtras: 10 } }];
    const req = new Request('https://nsmusic.com.br/api/orders/check-limit?phone=11988887777&familiaRef=escolhido');
    const data = await (await GET(req)).json();
    expect(data).toMatchObject({ isBlocked: true, reason: 'pacote_familia_indisponivel', restantes: 5 });
  });
});
