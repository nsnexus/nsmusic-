import { describe, it, expect, vi, beforeEach } from 'vitest';

let salvo;
vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(async () => salvo),
  updateOrder: vi.fn(async (_id, u) => { salvo = { ...salvo, ...u }; }),
}));
const { podeTerMusicaPerdida, recuperarMusica, recuperarAoAbrir } = await import('@/lib/recuperarMusica.js');

const antes = new Date(Date.now() - 3600e3).toISOString();
const pedido = { id: 'p1', createdAt: antes, sunoRequestedAt: antes, sunoTaskId: 'b', tarefasSubstituidas: ['a'], audioFiles: [] };
const tarefa = (id, url = `https://x/${id}.mp3`) => ({ id, status: 'COMPLETED', result: { data: url ? [{ audio_url: url }] : [] } });
const banco = (tarefas) => {
  const q = { then: (ok) => ok({ data: tarefas, error: null }) };
  for (const m of ['select', 'eq', 'order', 'limit']) q[m] = () => q;
  return { from: () => q };
};
const aplicar = vi.fn(async (id) => { salvo = { ...salvo, audioUrl: `https://x/${id}.mp3` }; });
beforeEach(() => { salvo = { ...pedido }; aplicar.mockClear(); });

describe('música gravada que não entrou no pedido', () => {
  it('reconhece só pelo pedido', () => {
    expect(podeTerMusicaPerdida(pedido)).toBe(true);
    expect(podeTerMusicaPerdida({ ...pedido, audioUrl: 'x' })).toBe(false);
    expect(podeTerMusicaPerdida({ ...pedido, sunoRequestedAt: new Date().toISOString() })).toBe(false);
    expect(podeTerMusicaPerdida({ id: 'p', createdAt: antes })).toBe(false);
  });
  it('põe a gravação pronta no pedido e guarda o motivo', async () => {
    expect(await recuperarMusica(pedido, {}, banco([tarefa('a')]), { aplicar })).toBe(true);
    expect(aplicar.mock.calls[0][0]).toBe('a');
    expect(salvo.musicaRecuperada.motivo).toBe('substituida');
  });
  it('prefere a gravação que o pedido esperava', async () => {
    await recuperarMusica(pedido, {}, banco([tarefa('a'), tarefa('b')]), { aplicar });
    expect(aplicar.mock.calls[0][0]).toBe('b');
  });
  it('não inventa: sem gravação pronta ou se o banco não gravou, devolve false', async () => {
    expect(await recuperarMusica(pedido, {}, banco([tarefa('a', '')]), { aplicar })).toBe(false);
    expect(await recuperarMusica(pedido, {}, banco([tarefa('a')]), { aplicar: async () => {} })).toBe(false);
  });
  it('ao abrir a página: uma vez por minuto', async () => {
    const db = banco([tarefa('a')]);
    expect(await recuperarAoAbrir(pedido, {}, db, { aplicar })).toBe(true);
    expect(await recuperarAoAbrir(pedido, {}, db, { aplicar })).toBe(false);
  });
});
