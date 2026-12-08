import { describe, it, expect, vi, afterEach } from 'vitest';
import { diagnosticarEfi } from '../../src/lib/efi.js';

const env = {
  EFI_ENV: 'production', EFI_CLIENT_ID: 'id', EFI_CLIENT_SECRET: 'segredo-nao-pode-vazar',
  EFI_PIX_KEY: '68471413000198', EFI_PROXY_URL: 'https://proxy.test', EFI_PROXY_SECRET: 's',
};

afterEach(() => vi.unstubAllGlobals());

function stub(respostas) {
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const { path } = JSON.parse(init.body);
    const r = respostas[path.startsWith('/v2/cob/') ? 'cob' : 'token'];
    return new Response(JSON.stringify(r.body), { status: r.status });
  }));
}

describe('diagnosticarEfi', () => {
  it('tudo certo: autentica e cria a cobrança de teste', async () => {
    stub({ token: { status: 200, body: { access_token: 't', expires_in: 3600 } }, cob: { status: 201, body: { txid: 'x', pixCopiaECola: '000201…', status: 'ATIVA' } } });
    const r = await diagnosticarEfi(env);
    expect(r.ok).toBe(true);
    expect(r.chave).toBe('…0198');
    expect(r.etapas.map((e) => e.ok)).toEqual([true, true]);
  });

  it('cobrança recusada: mostra a etapa e o motivo da Efí, sem segredo', async () => {
    stub({ token: { status: 200, body: { access_token: 't', expires_in: 3600 } }, cob: { status: 400, body: { nome: 'chave_invalida', mensagem: 'A chave não pertence ao titular' } } });
    const r = await diagnosticarEfi(env);
    expect(r.ok).toBe(false);
    expect(r.etapas[1]).toMatchObject({ etapa: 'criar cobrança de teste', ok: false, http: 400, motivo: 'chave_invalida: A chave não pertence ao titular' });
    expect(JSON.stringify(r)).not.toContain('segredo-nao-pode-vazar');
  });

  it('credencial recusada para na autenticação', async () => {
    stub({ token: { status: 401, body: { error: 'invalid_client', error_description: 'Invalid or inactive credentials' } } });
    const r = await diagnosticarEfi(env);
    expect(r.etapas).toEqual([expect.objectContaining({ etapa: 'autenticação', ok: false, http: 401, motivo: 'invalid_client: Invalid or inactive credentials' })]);
  });
});

describe('diagnosticarEfi com 5xx', () => {
  it('mostra que a ponte de certificado não conseguiu falar com a Efí', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'falha ao chamar a Efí' }), { status: 502 })));
    const r = await diagnosticarEfi(env);
    expect(r.etapas[0]).toMatchObject({ etapa: 'autenticação', ok: false, http: 502 });
    expect(r.etapas[0].motivo).toContain('Ponte de certificado');
  }, 15000);

  it('5xx da própria Efí aparece como resposta da Efí', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Service Unavailable</html>', { status: 503 })));
    const r = await diagnosticarEfi(env);
    expect(r.etapas[0].motivo).toContain('Efí respondeu 503');
  }, 15000);
});

describe('consultarPixPorE2e', () => {
  it('lê txid, valor, pagador e devoluções do Pix', async () => {
    const { consultarPixPorE2e } = await import('../../src/lib/efi.js');
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      const { path } = JSON.parse(init.body);
      if (path === '/oauth/token') return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 });
      expect(path).toBe('/v2/pix/E228964312026120400206IUef3617b6');
      return new Response(JSON.stringify({ endToEndId: 'E228964312026120400206IUef3617b6', txid: 'TX1234567890123456789012345', valor: '9.99', horario: '2026-12-04T00:20:00Z', pagador: { nome: 'LARA', cpf: '***' }, devolucoes: [{ valor: '9.99', status: 'EM_PROCESSAMENTO' }] }), { status: 200 });
    }));
    const r = await consultarPixPorE2e('E22896431202612040020 6IUef3617b6', env);
    expect(r).toEqual({ e2e: 'E228964312026120400206IUef3617b6', txid: 'TX1234567890123456789012345', valor: 9.99, horario: '2026-12-04T00:20:00Z', pagadorNome: 'LARA', devolvido: 9.99 });
  });

  it('ID inválido não consulta nada', async () => {
    const { consultarPixPorE2e } = await import('../../src/lib/efi.js');
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect(await consultarPixPorE2e('abc', env)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});

describe('diagnosticarEfi com duas contas (08/12/2026)', () => {
  const env2 = {
    ...env,
    EFI_WEBHOOK_SECRET: 'w1',
    EFI_CONTA2_CLIENT_ID: 'id2', EFI_CONTA2_CLIENT_SECRET: 'segredo2-nao-pode-vazar', EFI_CONTA2_PIX_KEY: 'chave-aleatoria-9999',
    EFI_CONTA2_PROXY_URL: 'https://proxy2.test', EFI_CONTA2_WEBHOOK_SECRET: 'w2',
  };

  function stubDuasContas({ conta2Recusa = false, webhook2 = 'https://nsmusic.ia.br/api/webhooks/efi?secret=w2' } = {}) {
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      const { path } = JSON.parse(init.body);
      const conta2 = String(url).startsWith('https://proxy2.test');
      if (path === '/oauth/token') {
        if (conta2 && conta2Recusa) return new Response(JSON.stringify({ error: 'invalid_client', error_description: 'Invalid or inactive credentials' }), { status: 401 });
        return new Response(JSON.stringify({ access_token: 't' }), { status: 200 });
      }
      if (path.startsWith('/v2/webhook/')) {
        return new Response(JSON.stringify({ webhookUrl: conta2 ? webhook2 : 'https://nsmusic.ia.br/api/webhooks/efi?secret=w1/pix' }), { status: 200 });
      }
      return new Response(JSON.stringify({ txid: 'x', pixCopiaECola: conta2 ? 'pix-conta2' : 'pix-conta1' }), { status: 201 });
    }));
  }

  it('testa cada conta separada e o topo mostra a conta ativa', async () => {
    stubDuasContas({ conta2Recusa: true });
    const r = await diagnosticarEfi({ ...env2, efiPrimaryAccount: 'fallback' });
    expect(r.contaAtiva).toBe('fallback');
    expect(r.contas.map((c) => [c.rotulo, c.ativa, c.ok])).toEqual([['Conta 1', false, true], ['Conta 2', true, false]]);
    // A conta 2 recusada não pode aparecer como "gerando" só porque a conta 1 cobre.
    expect(r.ok).toBe(false);
    expect(r.contas[1].etapas[0]).toMatchObject({ etapa: 'autenticação', ok: false, http: 401 });
    expect(JSON.stringify(r)).not.toContain('segredo2-nao-pode-vazar');
  });

  it('confere o aviso automático de cada conta sem devolver o segredo', async () => {
    stubDuasContas({ webhook2: 'https://nsmusic.ia.br/api/webhooks/efi?secret=outro' });
    const r = await diagnosticarEfi({ ...env2, efiPrimaryAccount: 'primary' });
    expect(r.contas[0].webhook).toEqual({ registrado: true, host: 'nsmusic.ia.br', apontaParaODominioAtual: true, segredoConfere: true });
    expect(r.contas[1].webhook).toMatchObject({ registrado: true, segredoConfere: false });
    expect(JSON.stringify(r)).not.toMatch(/w1|w2|outro/);
  });

  it('com uma conta só, continua como antes', async () => {
    stubDuasContas();
    const r = await diagnosticarEfi(env);
    expect(r.contas).toHaveLength(1);
    expect(r.contaAtiva).toBe('primary');
    expect(r.ok).toBe(true);
  });
});
