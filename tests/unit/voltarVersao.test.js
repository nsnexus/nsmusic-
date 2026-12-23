import { describe, it, expect, vi, beforeEach } from 'vitest';

let db;
vi.mock('@/lib/supabaseDb.js', () => ({ getOrder: async () => db, updateOrder: async (_id, m) => { db = { ...db, ...m }; } }));
vi.mock('@/lib/supabase-edge.js', () => ({ getSupabaseEdge: () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: async () => ({ data: [] }) }) }) }) }) }));

const { voltarVersao } = await import('@/lib/voltarVersao.js');
const { estaGravando } = await import('@/lib/ajusteAtendente.js');
const { conversar } = await import('@/lib/personaWhatsapp.js');
const { PERSONA_PADRAO } = await import('@/lib/personaConfig.js');

const letra = (n) => `[Verso]\nJunior meu filho querido versão ${n} da nossa linda canção`;
const v = (n) => ({ id: `t${n}`, taskId: `t${n}`, version: n, createdAt: `2026-12-2${n}T10:00:00Z`, audioUrl: `https://cdn/${n}a.mp3`, audioFiles: [`https://cdn/${n}a.mp3`, `https://cdn/${n}b.mp3`], lyrics: letra(n) });
const ok = { fetchImpl: async () => ({ ok: true }) };

beforeEach(() => {
  db = {
    id: 'p1', orderNumber: 'NS-MY-7357', customerPhone: '18981241900', honoreeName: 'Junior', paymentStatus: 'PAGO', productionStatus: 'AUDIO_GERADO', sunoTaskId: 't3',
    lyrics: letra(3), audioUrl: v(3).audioUrl, audioFiles: v(3).audioFiles, homenagemMusicaUrl: v(3).audioUrl, audioHistory: [v(3), v(2), v(1)],
  };
});

describe('voltar versão', () => {
  it('original: volta áudio e letra da primeira, sem mexer no pagamento', async () => {
    expect(await voltarVersao('p1', 'original', {}, ok)).toMatchObject({ ok: true, versao: 1, total: 3 });
    expect(db.audioFiles).toEqual(v(1).audioFiles);
    expect(db.lyrics).toBe(letra(1));
    expect(db.homenagemMusicaUrl).toBeNull();
    expect(db.audioHistory).toHaveLength(3);
    expect(db.audioHistory.filter((x) => x.active)).toHaveLength(1);
    expect(db.paymentStatus).toBe('PAGO');
  });
  it('anterior conta a partir da que está tocando, mesmo depois de já ter voltado uma', async () => {
    expect((await voltarVersao('p1', 'anterior', {}, ok)).versao).toBe(2);
    expect((await voltarVersao('p1', 'anterior', {}, ok)).versao).toBe(1);
    expect((await voltarVersao('p1', 'original', {}, ok)).motivo).toBe('ja_e_essa');
    expect((await voltarVersao('p1', '3', {}, ok)).versao).toBe(3);
  });
  it('não troca por áudio que não abre, nem com gravação em andamento', async () => {
    const antes = db;
    expect((await voltarVersao('p1', 'original', {}, { fetchImpl: async () => ({ ok: false }) })).motivo).toBe('audio_perdido');
    expect(db).toBe(antes);
    db = { ...db, gerandoNovaVersao: true };
    expect((await voltarVersao('p1', 'original', {}, ok)).motivo).toBe('gravando');
    expect(estaGravando(db)).toBe(true);
  });
  it('só uma versão: diz que não há outra', async () => {
    db = { ...db, audioHistory: [v(3)] };
    expect((await voltarVersao('p1', 'original', {}, ok)).motivo).toBe('uma_versao');
  });
});

describe('na conversa', () => {
  const rodar = async (passos, voltar) => {
    const ia = vi.fn();
    passos.forEach((p) => ia.mockResolvedValueOnce(p));
    const r = await conversar({ mensagens: ['não gostei, quero a original'], pedidos: [db], telefone: '5518981241900' }, {}, { ia, persona: PERSONA_PADRAO, conhecimento: '', voltarVersao: voltar });
    return { r, ia };
  };
  const pedir = { resposta: '', acao: { nome: 'voltar_versao', args: { qual: 'original' } }, pedido: 'p1' };

  it('volta na hora e conta', async () => {
    const voltar = vi.fn(async () => ({ ok: true, pedido: db, versao: 1, total: 3 }));
    const { r, ia } = await rodar([pedir, { resposta: 'Pronto, voltei pra original! Não paga nada.', acao: null }], voltar);
    expect(voltar).toHaveBeenCalledWith('p1', 'original', {});
    expect(ia.mock.calls[0][1]).toContain('3 versões gravadas');
    expect(r).toMatchObject({ gravou: true });
  });
  it('barra "já voltei" sem ter voltado', async () => {
    const { r } = await rodar([{ resposta: 'Já voltei a original!', acao: null }, { resposta: 'Você quer a primeira versão?', acao: null }]);
    expect(r.resposta).toContain('primeira versão');
  });
});
