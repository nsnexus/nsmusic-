import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { escolherParaConferir, VAGAS } from '@/lib/filaConferenciaPix';
import { aprovacaoNaoGravada } from '@/lib/aprovacaoGravada';
import { updateOrder } from '@/lib/supabaseDb';

const env = { SUPABASE_URL: 'https://db.test', NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' };
const pix = (n, extra) => Array.from({ length: n }, (_, i) => ({ txid: `${extra?.ajuste ? 'A' : 'P'}${i}`, ...extra }));

describe('fila de conferência de Pix', () => {
  it('muitos ajustes não pagos não tiram a vaga dos Pix novos', () => {
    const r = escolherParaConferir([...pix(200, { ajuste: true }), ...pix(100)]);
    expect(r.filter((c) => c.ajuste)).toHaveLength(VAGAS.ajustes);
    expect(r.slice(0, VAGAS.novos).map((c) => c.txid)).toEqual(pix(VAGAS.novos).map((c) => c.txid));
  });
  it('todo Pix é conferido em algum momento e nenhum repete na mesma passada', () => {
    const lista = pix(300, { copiou: true }); const vistos = new Set();
    for (let p = 0; p < 40; p++) {
      const r = escolherParaConferir(lista, p * 300000);
      expect(new Set(r.map((c) => c.txid)).size).toBe(r.length);
      r.forEach((c) => vistos.add(c.txid));
    }
    expect(vistos.size).toBe(300);
  });
});

it('só falha de gravação pede nova tentativa', () => {
  expect(aprovacaoNaoGravada({ applied: false, reason: 'update_failed' })).toBe(true);
  expect(aprovacaoNaoGravada({ applied: false, reason: 'order_not_found' })).toBe(true);
  expect(aprovacaoNaoGravada({ applied: false, reason: 'already_processed' })).toBe(false);
  expect(aprovacaoNaoGravada({ applied: true })).toBe(false);
});

describe('updateOrder com o banco falhando na leitura', () => {
  let leituras; let gravado;
  beforeEach(() => { gravado = null; });
  afterEach(() => vi.unstubAllGlobals());
  const ligar = (respostas) => {
    leituras = respostas;
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (init.method === 'PATCH') { gravado = JSON.parse(init.body); return new Response(null, { status: 204 }); }
      return leituras.shift();
    }));
  };
  it('não grava, para não apagar os extras', async () => {
    ligar([new Response('timeout', { status: 500 }), new Response('timeout', { status: 500 })]);
    await expect(updateOrder('p1', { campoLivre: 1 }, env)).rejects.toThrow(/antes de atualizar/);
    expect(gravado).toBeNull();
  });
  it('segunda leitura deu certo: grava preservando o que já existia', async () => {
    ligar([new Response('timeout', { status: 500 }), Response.json([{ extras: { paymentIntentId: 'TX' } }])]);
    await updateOrder('p1', { campoLivre: 1 }, env);
    expect(gravado.extras).toMatchObject({ paymentIntentId: 'TX', campoLivre: 1 });
  });
});
