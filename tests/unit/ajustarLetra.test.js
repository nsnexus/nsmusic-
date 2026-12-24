import { describe, it, expect, vi, beforeEach } from 'vitest';

const respostas = [];
const gravado = [];
vi.mock('@/lib/gemini.js', () => ({ runGeminiWithFailover: async () => respostas.shift() }));
vi.mock('@/lib/supabaseDb.js', () => ({ updateOrder: async (_id, u) => { gravado.push(u); } }));
vi.mock('@/lib/orderLookup.js', () => ({ findOrdersByPhone: async () => [], findRecentOrderByPhone: async () => null }));

const { ajustarLetra, letraComparavel, promptAjusteLetra } = await import('@/lib/agentTools');

const LETRA = '[Verso 1]\nJá dá vontade que chegue o Ano Novo,\nA casa se enche, começa o alvoroço\n[Refrão]\nFamília Mariano, meu maior presente';
const pedido = { id: 'p1', honoreeName: 'Família Mariano', lyrics: LETRA };

beforeEach(() => { respostas.length = 0; gravado.length = 0; });

describe('ajustarLetra', () => {
  it('se a IA devolve a mesma letra, tenta de novo e grava a que mudou', async () => {
    respostas.push(LETRA.replace('Já dá', 'Já  dá'), `[Verso 1]\nBora pra 2027, que chegue o Ano Novo,\nA casa se enche, começa o alvoroço\n[Refrão]\nFamília Mariano, meu maior presente`);
    const r = await ajustarLetra(pedido, 'Coloca no começo bora para 2027');
    expect(r.ok).toBe(true);
    expect(r.letra).toContain('2027');
    expect(gravado).toHaveLength(1);
  });

  it('duas vezes igual: não grava e devolve sem_mudanca', async () => {
    respostas.push(LETRA, LETRA + ' ');
    const r = await ajustarLetra(pedido, 'Coloca no começo bora para 2027');
    expect(r).toEqual({ ok: false, motivo: 'sem_mudanca' });
    expect(gravado).toHaveLength(0);
  });

  it('comparação ignora marcação e pontuação, mas o acento conta', () => {
    expect(letraComparavel('[Verso]\nJá dá, vontade!')).toBe(letraComparavel('já dá vontade'));
    expect(letraComparavel('Taísa')).not.toBe(letraComparavel('Taisa')); // o acento muda a pronúncia
  });

  it('prompt explica "coloca no começo" e proíbe devolver igual', () => {
    const p = promptAjusteLetra({ homenageado: 'X', instrucao: 'coloca no começo bora pra 2027', letra: LETRA });
    expect(p).toContain('coloca no começo X');
    expect(p).toContain('Devolver a mesma letra é proibido');
  });
});
