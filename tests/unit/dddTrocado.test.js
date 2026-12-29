import { beforeEach, describe, expect, it, vi } from 'vitest';

let linhas = [];
let consulta;
vi.mock('../../src/lib/supabase-edge.js', () => ({
  getSupabaseEdge: () => ({ from: () => {
    const q = { select: () => q, in: (c, v) => { consulta = { c, v }; return q; }, is: () => q, neq: () => q, order: () => q, limit: async () => ({ data: linhas, error: null }) };
    return q;
  } }),
}));
vi.mock('../../src/lib/supabaseSync.js', () => ({ mapSupabaseOrderToFirestore: (l) => l }));
const { buscarOutroDdd, daMesmaPessoa, porNome, partesDoNumero, nomeBate } = await import('../../src/lib/dddTrocado.js');
const { podeMexer } = await import('../../src/lib/ajusteAtendente.js');

const carol = { id: 'c', customerName: 'Roseli e Luiz', honoreeName: 'Carol', customerPhone: '(42) 99900-1122' };
const luiz = { id: 'l', customerName: 'Roseli', honoreeName: 'Luiz', customerPhone: '(44) 99900-1122' };
const estranho = { id: 'x', customerName: 'Marcos', honoreeName: 'Ana', customerPhone: '(11) 99900-1122' };

beforeEach(() => { linhas = [luiz, estranho]; });

describe('pedido com o DDD digitado errado', () => {
  it('procura o mesmo final nos outros DDDs, por lista exata', async () => {
    const r = await buscarOutroDdd('554299001122');
    expect(consulta.c).toBe('customer_phone_digits');
    expect(consulta.v).toContain('44999001122');
    expect(consulta.v).not.toContain('42999001122');
    expect(r[0]).toMatchObject({ id: 'l', dddTrocado: true });
  });
  it('só entra sozinho quando o nome de quem fez bate; estranho fica de fora', () => {
    expect(daMesmaPessoa([luiz, estranho], [carol]).map((p) => p.id)).toEqual(['l']);
    expect(daMesmaPessoa([luiz, estranho], [])).toEqual([]);
  });
  it('acha pelo nome que o cliente disse', () => {
    expect(porNome([luiz, estranho], 'Luiz').map((p) => p.id)).toEqual(['l']);
    expect(porNome([luiz, estranho], 'Pedro')).toEqual([]);
    expect(porNome([luiz, estranho], '')).toEqual([]);
  });
  it('número de fora do Brasil ou incompleto não procura', async () => {
    consulta = null;
    expect(await buscarOutroDdd('15551234567890')).toEqual([]);
    expect(partesDoNumero('99001122')).toBeNull();
    expect(consulta).toBeNull();
  });
  it('nome ignora acento e palavras soltas', () => {
    expect(nomeBate('José', 'jose da silva')).toBe(true);
    expect(nomeBate('minha família', 'família Souza')).toBe(false);
  });
  it('pode ajustar o pedido conferido, mas não o de um estranho', () => {
    expect(podeMexer({ ...luiz, dddTrocado: true }, { telefone: '554299001122' })).toBe(true);
    expect(podeMexer(estranho, { telefone: '554299001122' })).toBe(false);
  });
});
