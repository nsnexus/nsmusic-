import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buscarContas, contaCombina } from '@/lib/contasAdmin';

const conf = { url: 'https://db.test', headers: {} };
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// 2.500 contas: a procurada está bem depois das 100 primeiras.
const contas = Array.from({ length: 2500 }, (_, i) => ({ id: id(i), email: `cliente${i}@x.com`, user_metadata: {} }));
contas[2400] = { id: id(2400), email: 'Joana.Lima@gmail.com', user_metadata: { name: 'Joána Lima', whatsapp: '(94) 99123-4567' } };
let aceitaFiltro; let chamadas; let vinculos;

beforeEach(() => {
  aceitaFiltro = true; chamadas = []; vinculos = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = new URL(url); chamadas.push(u);
    if (u.pathname.endsWith('/orders')) return Response.json(vinculos);
    const porId = u.pathname.match(/users\/(.+)$/);
    if (porId) return Response.json(contas.find((c) => c.id === porId[1]) || {});
    const q = u.searchParams; const n = Number(q.get('per_page'));
    const base = aceitaFiltro && q.get('filter') ? contas.filter((c) => c.email.toLowerCase().includes(q.get('filter'))) : contas;
    return Response.json({ users: base.slice((q.get('page') - 1) * n, q.get('page') * n) }, { headers: { 'x-total-count': String(base.length) } });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const emails = async (o) => (await buscarContas(conf, o)).map((c) => c.email);

describe('buscarContas', () => {
  it('e-mail fora das 100 primeiras, com uma chamada só', async () => {
    expect(await emails({ termos: ['joana.lima@GMAIL.com'] })).toEqual(['Joana.Lima@gmail.com']);
    expect(chamadas).toHaveLength(1);
  });
  it('servidor que ignora o filtro: varre todas as páginas', async () => {
    aceitaFiltro = false;
    expect(await emails({ termos: ['joana.lima@gmail.com'] })).toEqual(['Joana.Lima@gmail.com']);
  });
  it('acha por parte do e-mail, nome sem acento e telefone', async () => {
    for (const t of ['joana.lima', 'joana lima', '94 99123-4567', '5594991234567']) expect(await emails({ termos: [t] })).toEqual(['Joana.Lima@gmail.com']);
  });
  it('telefone que só está num pedido já vinculado', async () => {
    vinculos = [{ user_id: id(7) }];
    expect(await emails({ termos: ['11988887777'] })).toEqual(['cliente7@x.com']);
  });
  it('por id e sem resultado', async () => {
    expect(await emails({ ids: [id(3)] })).toEqual(['cliente3@x.com']);
    expect(await emails({ termos: ['naoexiste@y.com'] })).toEqual([]);
  });
  it('texto com números não é tratado como telefone', () => {
    expect(contaCombina({ email: 'a@b.c', phone: '5594202412345' }, 'ana2024')).toBe(false);
  });
});
