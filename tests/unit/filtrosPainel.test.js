import { describe, it, expect } from 'vitest';
import { aplicarFiltrosDoPainel, aplicarOrdem } from '@/lib/filtrosPedidosAdmin';
import { buscarPainelResumo, traduzirResumo } from '@/lib/painelResumo';

const q = () => {
  const c = [];
  const o = { c };
  for (const m of ['or', 'eq', 'neq', 'in', 'filter', 'order']) o[m] = (...a) => { c.push([m, ...a]); return o; };
  return o;
};
const linha = { total: 100, vendas: 8, pix_n: 6, pix: 60, cartao_n: 2, cartao: 40, cartao_liquido: 37.6, cartao_liberado: 10 };
const bruto = { faturamento: linha, geracoes: { bot: 1, kie: 10 }, funil: { total: 20, pagos: 8 }, mercados: [{ us: false, todos: 18, visiveis: 12, novos: 1, producao: 2, finalizados: 3 }, { us: true, todos: 2, visiveis: 2, novos: 0, producao: 0, finalizados: 0 }] };

describe('filtros do painel no banco', () => {
  it('padrão esconde quem parou antes da letra, menos na busca', () => {
    expect(aplicarFiltrosDoPainel(q()).c[0][1]).toContain('production_status.not.in.');
    expect(aplicarFiltrosDoPainel(q(), { buscando: true }).c).toEqual([]);
  });
  it('valor desconhecido vindo da URL não entra na consulta', () => {
    expect(aplicarFiltrosDoPainel(q(), { producao: 'x),or(id.not.is.null', provedor: '1;', aba: 'z', tipo: 'z', pais: 'z' }).c).toEqual([]);
  });
  it('ordem por pagamento deixa não pago no fim', () => {
    expect(aplicarOrdem(q(), 'paidAt_desc').c[0]).toEqual(['order', 'paid_at', { ascending: false, nullsLast: true }]);
    expect(aplicarOrdem(q(), 'qualquer').c[0][1]).toBe('created_at');
  });
});

describe('resumo do painel', () => {
  it('traduz a conta do banco', () => {
    expect(traduzirResumo(bruto, 0.3)).toMatchObject({ faturamentoTotal: 100, faturamentoLiquido: 97.6, cardFees: 2.4, cardBlocked: 27.6, vendasCount: 8, gastoKie: 3, contagens: { ALL: { ALL: 14, NEW: 1 }, US: { ALL: 2 }, BR: { FINISHED: 3 } } });
  });
  it('sem a função no banco usa a conta antiga; banco lento dá erro em vez de pesar mais', async () => {
    const com = (message) => ({ rpc: async () => ({ data: null, error: { message } }) });
    expect(await buscarPainelResumo(com('HTTP 404: {"code":"PGRST202"}'))).toBeNull();
    await expect(buscarPainelResumo(com('timeout'))).rejects.toThrow('timeout');
  });
});
