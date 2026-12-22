import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NativeSupabaseClient } from '@/lib/supabase-edge';
import { assinaturaAudio } from '@/lib/assinaturaAudio';

let pedidos;
vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(async (id) => (pedidos[id] ? { id, ...pedidos[id] } : null)),
  updateOrder: vi.fn(async (id, d) => { Object.assign(pedidos[id], d); return { success: true }; }),
}));
const { diagnosticarAjuste, recuperarAjustesParados } = await import('@/lib/ajustesParados');

const AGORA = Date.now();
const min = (m) => new Date(AGORA - m * 60000).toISOString();
const TX = 'TXAJUSTE00000000000000000001';
const audio = { audioUrl: 'https://r2/a.mp3', audioFiles: ['https://r2/a.mp3'] };
const antes = assinaturaAudio(audio);

// Banco falso atrás do cliente REAL: `config` com chave única, update condicionado e, como o
// PostgREST, sem devolver linha se não houver select.
let config;
const db = new NativeSupabaseClient('https://db.test', 'k');
beforeEach(() => {
  config = {};
  pedidos = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const u = new URL(url); const q = u.searchParams; const tabela = u.pathname.split('/').pop();
    if (tabela === 'order_payment_intents') {
      return Response.json(Object.keys(pedidos).map((id) => ({ order_id: id, txid: TX, expected_amount: 1.99, created_at: min(60) })));
    }
    if (tabela === 'orders') {
      return Response.json(Object.entries(pedidos).map(([id, p]) => ({
        id, production_status: 'AUDIO_GERADO', audio_url: p.audioUrl, audio_files: p.audioFiles, suno_task_id: p.sunoTaskId, suno_requested_at: p.sunoRequestedAt, extras: p,
      })));
    }
    if (init.method === 'POST') {
      const [l] = JSON.parse(init.body);
      if (config[l.chave]) return new Response('dup', { status: 409 });
      config[l.chave] = l; return new Response(null, { status: 201 });
    }
    if (init.method === 'PATCH') {
      const l = config[q.get('chave').slice(3)];
      if (`eq.${l.valor.tentativas}` !== q.get('valor->>tentativas')) return Response.json([]);
      Object.assign(l, JSON.parse(init.body));
      return q.has('select') ? Response.json([{ chave: l.chave }]) : new Response(null, { status: 204 });
    }
    return Response.json(Object.values(config));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const deps = (ok = true) => ({
  regerarMusica: vi.fn(async () => (ok ? { ok: true, taskId: 'nova' } : { ok: false, motivo: 'falha_na_geracao' })),
  avisarCliente: vi.fn(async () => {}), avisarDono: vi.fn(async () => {}),
});
const envelhecer = (m) => { for (const l of Object.values(config)) l.updated_at = min(m); };

describe('recuperarAjustesParados', () => {
  it('interrompido: espera uma rodada, depois grava uma vez só e registra', async () => {
    pedidos.p1 = { ...audio, ajustesPendentes: { [TX]: { tipo: 'ritmo', estilo: 'Pagode', valor: 1.99, criadoEm: min(60) } } };
    const d = deps();
    await recuperarAjustesParados({}, db, { deps: d });
    expect(d.regerarMusica).not.toHaveBeenCalled(); // pode estar sendo aplicado agora
    envelhecer(6);
    expect((await recuperarAjustesParados({}, db, { deps: d })).retomados).toBe(1);
    expect(d.regerarMusica.mock.calls[0][1]).toMatchObject({ novoEstilo: 'Pagode', pago: true });
    expect(pedidos.p1.ajustePaymentIds).toEqual([TX]);
    await recuperarAjustesParados({}, db, { deps: d });
    expect(d.regerarMusica).toHaveBeenCalledTimes(1);
  });

  it('gravação que falhou: tenta 2 vezes e depois deixa para gente', async () => {
    pedidos.p1 = { ...audio, ajustesAplicados: [{ txid: TX, tipo: 'ritmo', estilo: 'Forró', ok: false, pagoEm: min(50), assinaturaAntes: antes }] };
    const d = deps(false);
    await recuperarAjustesParados({}, db, { deps: d });
    envelhecer(25);
    await recuperarAjustesParados({}, db, { deps: d });
    envelhecer(25);
    expect((await recuperarAjustesParados({}, db, { deps: d })).precisamDeGente).toBe(1);
    expect(d.regerarMusica).toHaveBeenCalledTimes(2);
  });

  it('duas rodadas ao mesmo tempo gravam uma vez só', async () => {
    pedidos.p1 = { ...audio, ajustesAplicados: [{ txid: TX, tipo: 'ritmo', estilo: 'Forró', ok: false, pagoEm: min(50), assinaturaAntes: antes }] };
    const d = deps();
    await Promise.all([recuperarAjustesParados({}, db, { deps: d }), recuperarAjustesParados({}, db, { deps: d })]);
    expect(d.regerarMusica).toHaveBeenCalledTimes(1);
  });
});

describe('diagnosticarAjuste', () => {
  const aplicado = (extra) => ({ ...audio, ajustesAplicados: [{ txid: TX, tipo: 'ritmo', estilo: 'Rock', ok: true, pagoEm: min(50), assinaturaAntes: antes, ...extra }] });
  const sit = (p) => diagnosticarAjuste(p, TX, AGORA).situacao;

  it('áudio mudou (gravou ou resolveram à mão): não mexe', () => {
    expect(sit({ ...aplicado(), audioFiles: ['https://r2/b.mp3'] })).toBe('pronto');
  });
  it('começou e falhou calado: refaz; ainda no prazo: espera', () => {
    expect(sit(aplicado())).toBe('refazer');
    expect(sit(aplicado({ pagoEm: min(5) }))).toBe('gravando');
    expect(sit({ ...aplicado(), gerandoNovaVersao: true })).toBe('gravando');
  });
  it('letra que não é a deste ajuste e pendente perdido vão para gente', () => {
    expect(sit(aplicado({ tipo: 'letra' }))).toBe('humano');
    expect(sit({ ...audio })).toBe('humano');
  });
  it('gravou e só o registro se perdeu: registra sem gravar de novo', () => {
    const p = { ...audio, sunoTaskId: 't9', sunoRequestedAt: min(30), audioHistory: [{ taskId: 't9' }], ajustesPendentes: { [TX]: { tipo: 'ritmo', criadoEm: min(60) } } };
    expect(sit(p)).toBe('registrar');
    expect(sit({ ...p, ajustesAplicados: [{ txid: 'OUTRO', taskId: 't9' }] })).toBe('humano');
  });
});
