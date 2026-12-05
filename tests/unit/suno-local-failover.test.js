import { describe, it, expect, vi, beforeEach } from 'vitest';

let store = {};
let configStore = {};

vi.mock('@/lib/supabase-edge', () => ({
  getSupabaseEdge: vi.fn(() => ({
    from: (table) => {
      if (table === 'config') {
        return {
          select: () => ({
            eq: (_col, chave) => ({
              maybeSingle: () => Promise.resolve({ data: configStore[chave] || null })
            })
          })
        };
      }
      return {
        update: (data) => ({
          eq: (_col, val) => {
            store[val] = { ...(store[val] || {}), ...data };
            return Promise.resolve({ data: null, error: null });
          }
        }),
        select: () => {
          const filters = [];
          const query = {
            or: () => ({
              maybeSingle: () => Promise.resolve({ data: null })
            }),
            eq: (col, val) => {
              filters.push({ col, val, op: 'eq' });
              return query;
            },
            neq: (col, val) => {
              filters.push({ col, val, op: 'neq' });
              return query;
            },
            limit: () => {
              const matches = Object.values(store).filter(item => {
                return filters.every(f => {
                  if (f.op === 'eq') {
                    return item[f.col] === f.val || item.sunoProvider === f.val || item.productionStatus === f.val;
                  }
                  if (f.op === 'neq') {
                    return item.id !== f.val;
                  }
                  return true;
                });
              });
              return Promise.resolve({ data: matches, error: null });
            }
          };
          return query;
        }
      };
    }
  }))
}));

vi.mock('@/lib/supabaseDb', () => ({
  getOrder: vi.fn(async (id) => (store[id] ? { id, ...store[id] } : null)),
  updateOrder: vi.fn(async (id, data) => {
    store[id] = { ...(store[id] || {}), ...data };
    return { success: true };
  }),
}));

vi.mock('@/lib/db', () => ({
  saveTask: vi.fn(async (taskId, status, result, orderId, meta) => {
    store[taskId] = { status, result, orderId, ...(meta || {}) };
    return true;
  }),
  getTask: vi.fn(async (taskId) => store[taskId] || null),
  updateTaskResult: vi.fn(async () => true),
  extractAudioTracks: vi.fn((data) => data?.tracks || []),
}));

vi.mock('@/lib/configSite', () => ({
  lerConfigSite: vi.fn(async (env) => {
    return env?.MOCK_CONFIG || {};
  })
}));

const {
  PROVIDER_KIE,
  PROVIDER_SUNO_LOCAL,
  resolvePrimaryProvider,
  requestSunoGeneration
} = await import('@/lib/suno');

const { GET } = await import('@/app/api/suno/status/route');

describe('Suno Local Worker e Failover', () => {
  beforeEach(() => {
    store = {};
    configStore = {};
    vi.clearAllMocks();
  });

  it('resolvePrimaryProvider reconhece suno_local quando configurado no site', async () => {
    const env = { MOCK_CONFIG: { sunoPrimaryProvider: 'suno_local' } };
    const provider = await resolvePrimaryProvider(env);
    expect(provider).toBe(PROVIDER_SUNO_LOCAL);
  });

  it('requestSunoGeneration com suno_local cria tarefa local pendente sem chamar APIs externas', async () => {
    const result = await requestSunoGeneration({
      orderId: 'pedido-123',
      prompt: 'Letra de teste',
      tags: 'Acoustic',
      preferredProvider: PROVIDER_SUNO_LOCAL
    }, {});

    expect(result.ok).toBe(true);
    expect(result.provider).toBe(PROVIDER_SUNO_LOCAL);
    expect(result.taskId).toContain('suno_local_pedido-123');
    expect(store['pedido-123']?.sunoProvider).toBe(PROVIDER_SUNO_LOCAL);
    expect(store['pedido-123']?.productionStatus).toBe('GERANDO_AUDIO');
  });

  it('requestSunoGeneration desvia automaticamente para Kie.ai quando o robô local já está ocupado gerando outro pedido', async () => {
    // Pedido 1 já está sendo gerado ativamente pelo robô local
    store['pedido-em-andamento'] = {
      id: 'pedido-em-andamento',
      suno_provider: PROVIDER_SUNO_LOCAL,
      production_status: 'GERANDO_AUDIO',
      suno_requested_at: new Date().toISOString()
    };

    store['novo-pedido-2'] = {
      id: 'novo-pedido-2'
    };

    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ code: 200, data: { taskId: 'kie_task_concorrente_999' } })
    });

    try {
      const env = { KIE_API_KEY: 'test-kie-key' };
      const result = await requestSunoGeneration({
        orderId: 'novo-pedido-2',
        prompt: 'Letra concorrente',
        tags: 'Acoustic',
        preferredProvider: PROVIDER_SUNO_LOCAL
      }, env);

      expect(result.ok).toBe(true);
      expect(result.provider).toBe(PROVIDER_KIE);
      expect(result.taskId).toBe('kie_task_concorrente_999');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('requestSunoGeneration desvia para Kie.ai quando o pedido tem voz personalizada do cliente mesmo se suno_local for o provedor', async () => {
    store['pedido-custom-voice'] = {
      id: 'pedido-custom-voice',
      isCustomVoice: true,
      customVoiceId: 'voice_abc123'
    };

    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ code: 200, data: { taskId: 'kie_task_voice_123' } })
    });

    try {
      const env = { KIE_API_KEY: 'test-kie-key' };
      const result = await requestSunoGeneration({
        orderId: 'pedido-custom-voice',
        prompt: 'Letra de teste',
        tags: 'Acoustic',
        preferredProvider: PROVIDER_SUNO_LOCAL
      }, env);

      expect(result.ok).toBe(true);
      expect(result.provider).toBe(PROVIDER_KIE);
      expect(result.taskId).toBe('kie_task_voice_123');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('GET /api/suno/status devolve COMPLETED quando o robô já salvou musicUrl', async () => {
    const taskId = 'suno_local_ped-1';
    store[taskId] = {
      orderId: 'ped-1',
      provider: PROVIDER_SUNO_LOCAL,
      status: 'PROCESSING'
    };
    store['ped-1'] = {
      id: 'ped-1',
      sunoProvider: PROVIDER_SUNO_LOCAL,
      musicUrl: 'https://r2.nsmusic.com.br/faixa1.mp3',
      musicUrl2: 'https://r2.nsmusic.com.br/faixa2.mp3'
    };

    const req = new Request(`https://nsmusic.com.br/api/suno/status?taskId=${taskId}`);
    const res = await GET(req);
    const json = await res.json();

    expect(json.status).toBe('COMPLETED');
    expect(json.tracks).toHaveLength(2);
    expect(json.tracks[0].audioUrl).toBe('https://r2.nsmusic.com.br/faixa1.mp3');
  });

  it('GET /api/suno/status mantém PROCESSING enquanto robô ainda está dentro do prazo', async () => {
    const taskId = 'suno_local_ped-2';
    store[taskId] = {
      orderId: 'ped-2',
      provider: PROVIDER_SUNO_LOCAL,
      status: 'PROCESSING',
      createdAt: new Date().toISOString()
    };
    store['ped-2'] = {
      id: 'ped-2',
      sunoProvider: PROVIDER_SUNO_LOCAL,
      sunoRequestedAt: new Date().toISOString()
    };

    const req = new Request(`https://nsmusic.com.br/api/suno/status?taskId=${taskId}`);
    const res = await GET(req);
    const json = await res.json();

    expect(json.status).toBe('PROCESSING');
    expect(json.provider).toBe(PROVIDER_SUNO_LOCAL);
  });
  it('cover do ajuste de letra: chama o upload-cover da Kie com o áudio atual e registra a tarefa', async () => {
    store['ped-cover'] = { id: 'ped-cover', audioUrl: 'https://r2.nsmusic.com.br/v1.mp3' };
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ code: 200, data: { taskId: 'kie_cover_1' } }) });
    try {
      const { requestSunoCover } = await import('@/lib/suno');
      const r = await requestSunoCover({ orderId: 'ped-cover', prompt: '[Verse] nova', tags: 'Sertanejo', uploadUrl: 'https://r2.nsmusic.com.br/v1.mp3' }, { KIE_API_KEY: 'k' });
      expect(r).toMatchObject({ ok: true, taskId: 'kie_cover_1', cover: true });
      const [url, opts] = global.fetch.mock.calls[0];
      expect(url).toBe('https://api.kie.ai/api/v1/generate/upload-cover');
      expect(JSON.parse(opts.body)).toMatchObject({ uploadUrl: 'https://r2.nsmusic.com.br/v1.mp3', prompt: '[Verse] nova', customMode: true, instrumental: false });
      expect(store['kie_cover_1']).toBeTruthy();
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe('Salpx como provedor', () => {
  beforeEach(() => {
    store = {};
    vi.clearAllMocks();
  });

  it('Kie sem crédito: cai na Salpx quando há chave da Salpx', async () => {
    store['pedido-salpx'] = { id: 'pedido-salpx', honoreeName: 'Ana' };
    const originalFetch = global.fetch;
    const chamadas = [];
    global.fetch = vi.fn(async (url, init) => {
      chamadas.push(String(url));
      if (String(url).includes('kie.ai')) return new Response(JSON.stringify({ code: 402, msg: 'insufficient credits' }), { status: 200 });
      return new Response(JSON.stringify({ code: 'success', data: 'task_salpx_1' }), { status: 200 });
    });
    try {
      const r = await requestSunoGeneration({ orderId: 'pedido-salpx', prompt: 'Letra', tags: 'Sertanejo', preferredProvider: PROVIDER_KIE }, { KIE_API_KEY: 'k', SALPX_API_KEY: 's' });
      expect(r).toMatchObject({ ok: true, provider: 'salpx', taskId: 'task_salpx_1' });
      expect(chamadas.some((u) => u.includes('salpx.com/suno/submit/MUSIC'))).toBe(true);
      expect(store['pedido-salpx'].sunoProvider).toBe('salpx');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('Salpx como principal e com falha: cai na Kie', async () => {
    store['pedido-s2'] = { id: 'pedido-s2' };
    const originalFetch = global.fetch;
    global.fetch = vi.fn(async (url) => {
      if (String(url).includes('salpx.com')) return new Response(JSON.stringify({ code: 'error', message: 'down' }), { status: 500 });
      return new Response(JSON.stringify({ code: 200, data: { taskId: 'kie_ok' } }), { status: 200 });
    });
    try {
      const r = await requestSunoGeneration({ orderId: 'pedido-s2', prompt: 'L', tags: 'T', preferredProvider: 'salpx' }, { KIE_API_KEY: 'k', SALPX_API_KEY: 's' });
      expect(r).toMatchObject({ ok: true, provider: PROVIDER_KIE });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('voz do cliente nunca vai para a Salpx', async () => {
    store['pedido-voz'] = { id: 'pedido-voz', isCustomVoice: true, customVoiceId: 'v1', voiceType: 'minha_voz' };
    const originalFetch = global.fetch;
    const chamadas = [];
    global.fetch = vi.fn(async (url) => {
      chamadas.push(String(url));
      return new Response(JSON.stringify({ code: 500, msg: 'erro' }), { status: 500 });
    });
    try {
      await requestSunoGeneration({ orderId: 'pedido-voz', prompt: 'L', tags: 'T', preferredProvider: 'salpx' }, { KIE_API_KEY: 'k', SALPX_API_KEY: 's' });
      expect(chamadas.some((u) => u.includes('salpx.com'))).toBe(false);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe('GET /api/suno/status com tarefa da Salpx', () => {
  it('pronta: devolve COMPLETED e grava o resultado', async () => {
    store = {};
    const { updateTaskResult } = await import('@/lib/db');
    store['task_s'] = { orderId: 'ped-s', provider: 'salpx', status: 'PROCESSING' };
    store['ped-s'] = { id: 'ped-s', sunoProvider: 'salpx', productionStatus: 'GERANDO_AUDIO' };
    const originalFetch = global.fetch;
    process.env.SALPX_API_KEY = 'chave-teste';
    global.fetch = vi.fn(async () => new Response(JSON.stringify({
      code: 'success',
      data: { status: 'SUCCESS', clips: { c1: { audio_url: 'https://cdn1.suno.ai/1.mp3' }, c2: { audio_url: 'https://cdn1.suno.ai/2.mp3' } } },
    }), { status: 200 }));
    try {
      const res = await GET(new Request('https://nsmusic.com.br/api/suno/status?taskId=task_s&orderId=ped-s'));
      const json = await res.json();
      expect(json.status).toBe('COMPLETED');
      expect(updateTaskResult).toHaveBeenCalledWith('task_s', expect.objectContaining({ provider: 'salpx' }), 'ped-s', expect.anything());
      expect(global.fetch.mock.calls[0][0]).toBe('https://www.salpx.com/suno/fetch/task_s');
    } finally {
      global.fetch = originalFetch;
      delete process.env.SALPX_API_KEY;
    }
  });
});

describe('GET /api/suno/status com a gravação de um ajuste já concluída na tarefa', () => {
  it('grava a versão nova no pedido mesmo ele já tendo música e aviso enviado', async () => {
    store = {};
    const { updateTaskResult } = await import('@/lib/db');
    updateTaskResult.mockClear();
    store['t-ajuste'] = { status: 'COMPLETED', orderId: 'ped-aj', provider: 'kie', result: { tracks: [{ audio_url: 'https://cdn1.suno.ai/nova.mp3' }] } };
    store['ped-aj'] = { audioUrl: 'https://r2/antiga.mp3', whatsappSent: true, productionStatus: 'GERANDO_AUDIO', sunoTaskId: 't-ajuste' };
    const res = await GET(new Request('https://nsmusic.com.br/api/suno/status?taskId=t-ajuste&orderId=ped-aj'));
    expect((await res.json()).status).toBe('COMPLETED');
    expect(updateTaskResult).toHaveBeenCalledWith('t-ajuste', expect.anything(), 'ped-aj', expect.anything());
  });

  it('pedido já com a música desta tarefa: não regrava', async () => {
    store = {};
    const { updateTaskResult } = await import('@/lib/db');
    updateTaskResult.mockClear();
    store['t-ok'] = { status: 'COMPLETED', orderId: 'ped-ok', result: { tracks: [{ audio_url: 'https://x/a.mp3' }] } };
    store['ped-ok'] = { audioUrl: 'https://r2/a.mp3', whatsappSent: true, productionStatus: 'AUDIO_GERADO', sunoTaskId: 't-ok' };
    await GET(new Request('https://nsmusic.com.br/api/suno/status?taskId=t-ok&orderId=ped-ok'));
    expect(updateTaskResult).not.toHaveBeenCalled();
  });
});
