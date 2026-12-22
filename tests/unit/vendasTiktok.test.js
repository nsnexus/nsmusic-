import { describe, it, expect, vi, beforeEach } from 'vitest';

const consultados = [];
vi.mock('@/lib/vendasPeriodo', () => ({
  diaFechadoValido: (item) => Boolean(item?.calculadoEm),
  buscarPedidosDoIntervalo: async (_s, de) => {
    consultados.push(de);
    const pago = { paymentStatus: 'PAGO', paidAt: `${de}T12:00:00`, createdAt: `${de}T11:00:00`, paidAmount: 10 };
    return [{ ...pago, id: 'a', ttclid: 'x' }, { ...pago, id: 'b', fbclid: 'y' }];
  },
}));

const { calcularTiktokDoMes } = await import('@/lib/vendasTiktok.js');

let guardado;
const supabase = {
  from: () => ({
    select: () => ({ eq: () => ({ limit: async () => ({ data: guardado ? [{ valor: guardado }] : [], error: null }) }) }),
    upsert: async (linha) => { guardado = linha.valor; return { error: null }; },
  }),
};
const agora = new Date('2026-12-10T15:00:00-03:00');

beforeEach(() => { consultados.length = 0; guardado = null; });

describe('calcularTiktokDoMes', () => {
  it('conta só as vendas do TikTok e vai em partes até não sobrar dia', async () => {
    const primeira = await calcularTiktokDoMes(supabase, '2026-12', agora);
    expect(primeira.dias['2026-12-10']).toEqual({ vendas: 1, faturamento: 10 });
    expect(consultados).toEqual(['2026-12-10', '2026-12-09', '2026-12-08', '2026-12-07', '2026-12-06', '2026-12-05']);
    expect(primeira.pendentes).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);

    consultados.length = 0;
    const segunda = await calcularTiktokDoMes(supabase, '2026-12', agora);
    expect(segunda.pendentes).toEqual([]);
    // Dias já guardados não voltam ao banco; hoje e ontem sim.
    expect(consultados).toEqual(['2026-12-10', '2026-12-09', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01']);
  });
});
