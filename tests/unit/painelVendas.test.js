import { describe, it, expect, vi, beforeEach } from 'vitest';

// Cotação fixa: teste não depende do Banco Central.
vi.mock('@/lib/dolarCartao', async (original) => ({ ...(await original()), ptaxPorDia: async () => () => 5.6568 }));


const montar = vi.fn();
const gastoAds = vi.fn(async () => ({ meta: { byDate: {} } }));
vi.mock('../../src/lib/vendasPeriodo', () => ({ calcularVendas: (...a) => montar(...a) }));
vi.mock('../../src/lib/resumoDia', () => ({ gastoAnunciosComManual: (...a) => gastoAds(...a) }));

const { obterPainel } = await import('../../src/lib/painelVendas.js');

let config;
let metricas;
let custos = null;
function banco() {
  return {
    from: (tabela) => {
      const q = {
        select: () => q,
        eq: () => q,
        in: async () => (custos ? { data: custos, error: null } : { data: null, error: { message: 'fora' } }),
        limit: async () => ({ data: config ? [{ valor: config }] : [], error: null }),
        upsert: async (linha) => {
          if (tabela === 'config') config = linha.valor;
          else metricas.push(...linha);
          return { error: null };
        },
      };
      return q;
    },
  };
}

const agora = new Date('2026-12-03T21:00:00Z'); // 18h em Brasília
const painel = (atualizadoEm, fat = 100) => ({
  ok: true, v: 2, atualizadoEm,
  hoje: { dia: '2026-12-03', faturamento: fat, vendas: 5 },
  ontem: { dia: '2026-12-02', faturamento: 50, vendas: 3 },
  mes: { mes: '2026-12', faturamento: 150, vendas: 8, dias: [{ dia: '2026-12-03', faturamento: fat, vendas: 5 }] },
});

beforeEach(() => {
  config = null;
  custos = null;
  metricas = [];
  montar.mockReset();
  gastoAds.mockReset();
  gastoAds.mockResolvedValue({ meta: { byDate: {} } });
});

describe('obterPainel', () => {
  it('sem nada guardado: calcula na hora, guarda e grava hoje/ontem na metricas_diarias', async () => {
    montar.mockResolvedValue(painel(agora.toISOString()));
    const r = await obterPainel({}, banco(), { agora });
    expect(r.hoje.faturamento).toBe(100);
    expect(config.hoje.faturamento).toBe(100);
    expect(metricas).toEqual([{ dia: '2026-12-03', faturamento: 100, vendas: 5 }, { dia: '2026-12-02', faturamento: 50, vendas: 3 }]);
  });

  it('guardado há 30 s: devolve na hora sem recalcular', async () => {
    config = painel(new Date(agora.getTime() - 30000).toISOString());
    const r = await obterPainel({}, banco(), { agora, emSegundoPlano: vi.fn() });
    expect(r.atualizando).toBe(false);
    expect(montar).not.toHaveBeenCalled();
  });

  it('guardado há 5 min: devolve na hora e recalcula em segundo plano', async () => {
    config = painel(new Date(agora.getTime() - 5 * 60000).toISOString(), 80);
    montar.mockResolvedValue(painel(agora.toISOString(), 120));
    const fila = [];
    const r = await obterPainel({}, banco(), { agora, emSegundoPlano: (p) => fila.push(p) });
    expect(r).toMatchObject({ atualizando: true, hoje: { faturamento: 80 } });
    await Promise.all(fila);
    expect(config.hoje.faturamento).toBe(120);
  });

  it('guardado de ontem não serve para hoje', async () => {
    config = { ...painel(new Date(agora.getTime() - 30000).toISOString()), hoje: { dia: '2026-12-02', faturamento: 9, vendas: 1 } };
    montar.mockResolvedValue(painel(agora.toISOString()));
    const r = await obterPainel({}, banco(), { agora });
    expect(r.hoje.dia).toBe('2026-12-03');
    expect(montar).toHaveBeenCalled();
  });

  it('banco lento e guardado velho: mostra o guardado marcado como desatualizado', async () => {
    config = painel(new Date(agora.getTime() - 40 * 60000).toISOString());
    montar.mockRejectedValue(new Error('timeout'));
    const r = await obterPainel({}, banco(), { agora });
    expect(r).toMatchObject({ desatualizado: true, hoje: { faturamento: 100 } });
  });

  it('forcar recalcula mesmo com guardado novo', async () => {
    config = painel(new Date(agora.getTime() - 10000).toISOString(), 70);
    montar.mockResolvedValue(painel(agora.toISOString(), 130));
    const r = await obterPainel({}, banco(), { agora, forcar: true });
    expect(r.hoje.faturamento).toBe(130);
  });

  it('somenteGuardado=true devolve o painel salvo de hoje sem recalcular em segundo plano', async () => {
    config = painel(new Date(agora.getTime() - 20 * 60000).toISOString(), 95);
    const emSegundoPlano = vi.fn();
    const r = await obterPainel({}, banco(), { agora, somenteGuardado: true, emSegundoPlano });
    expect(r).toMatchObject({ atualizando: false, hoje: { faturamento: 95 } });
    expect(montar).not.toHaveBeenCalled();
    expect(emSegundoPlano).not.toHaveBeenCalled();
  });

  it('painel guardado com a conta antiga é refeito, não mostrado', async () => {
    config = { ...painel(agora.toISOString(), 80), v: undefined };
    montar.mockResolvedValue(painel(agora.toISOString(), 120));
    const r = await obterPainel({}, banco(), { agora, somenteGuardado: true });
    expect(r.hoje.faturamento).toBe(120);
  });

  it('lucro desconta Kie e WhatsApp; dia sem conta é estimado pela média por venda', async () => {
    const p = painel(agora.toISOString());
    p.mes.dias.push({ dia: '2026-12-02', faturamento: 50, vendas: 3 });
    montar.mockResolvedValue(p);
    gastoAds.mockResolvedValue({ meta: { byDate: { '2026-12-03': 40, '2026-12-02': 20 } } });
    custos = [{ dia: '2026-12-03', gasto_kie: 10, gasto_whatsapp: 2 }, { dia: '2026-12-02', gasto_kie: 0, gasto_whatsapp: 0 }];
    const r = await obterPainel({}, banco(), { agora, forcar: true });
    expect(r.mes.dias).toMatchObject([{ anuncios: 40, kie: 11.07, whatsapp: 2, lucro: 46.93 }, { anuncios: 20, kie: 6.64, whatsapp: 1.2, custoEstimado: true, lucro: 22.16 }]);
    expect(r.anuncios).toMatchObject({ hoje: 40, mes: 60, lucroHoje: 46.93, lucroMes: 69.09 });
    expect(r.custos).toEqual({ hoje: { kie: 11.07, whatsapp: 2 }, mes: { kie: 17.71, whatsapp: 3.2, diasSemConta: 0, diasEstimados: 1 } });
  });

  it('quando a API de anúncios falha, preserva os últimos gastos e recalcula o lucro com as vendas novas', async () => {
    const salvoEm = new Date(agora.getTime() - 10 * 60000).toISOString();
    config = {
      ...painel(salvoEm, 100),
      anuncios: { hoje: 40, mes: 60, lucroHoje: 60, lucroMes: 90, atualizadoEm: salvoEm, desatualizado: false },
      mes: {
        mes: '2026-12',
        faturamento: 150,
        vendas: 8,
        dias: [
          { dia: '2026-12-03', faturamento: 100, vendas: 5, anuncios: 40 },
          { dia: '2026-12-02', faturamento: 50, vendas: 3, anuncios: 20 },
        ],
      },
    };
    montar.mockResolvedValue({
      ok: true,
      atualizadoEm: agora.toISOString(),
      hoje: { dia: '2026-12-03', faturamento: 120, vendas: 6 },
      ontem: { dia: '2026-12-02', faturamento: 50, vendas: 3 },
      mes: {
        mes: '2026-12',
        faturamento: 170,
        vendas: 9,
        dias: [
          { dia: '2026-12-03', faturamento: 120, vendas: 6 },
          { dia: '2026-12-02', faturamento: 50, vendas: 3 },
        ],
      },
    });
    gastoAds.mockRejectedValue(new Error('tempo esgotado'));

    const r = await obterPainel({}, banco(), { agora, forcar: true });
    expect(r.anuncios).toMatchObject({
      hoje: 40,
      mes: 60,
      lucroHoje: 80,
      lucroMes: 110,
      desatualizado: true,
      atualizadoEm: salvoEm,
    });
    expect(r.mes.dias[0].anuncios).toBe(40);
    expect(r.mes.dias[1].anuncios).toBe(20);
  });
});
