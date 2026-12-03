import { describe, it, expect, vi } from 'vitest';
import { enviarParaSalpx, consultarSalpx, normalizarResultadoSalpx, montarPedidoSalpx } from '../../src/lib/salpx.js';
import { extractAudioTracks } from '../../src/lib/audioTracks.js';

const env = { SALPX_API_KEY: 'k' };
const resp = (body, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('Salpx', () => {
  it('monta a letra e o estilo no modo personalizado com modelo V6', () => {
    expect(montarPedidoSalpx({ prompt: '[Verse] oi', tags: 'sertanejo', title: 'Para Ana' }, env))
      .toEqual({ prompt: '[Verse] oi', tags: 'sertanejo', title: 'Para Ana', mv: 'V6', make_instrumental: false });
    expect(montarPedidoSalpx({ prompt: 'x', tags: 'y' }, { SALPX_SUNO_MODEL: 'qualquer' }).mv).toBe('V6');
  });

  it('envia para /suno/submit/MUSIC e devolve a tarefa', async () => {
    const f = resp({ code: 'success', data: 'task_123' });
    const r = await enviarParaSalpx({ prompt: 'p', tags: 't' }, env, f);
    expect(r).toEqual({ ok: true, taskId: 'task_123' });
    expect(f.mock.calls[0][0]).toBe('https://www.salpx.com/suno/submit/MUSIC');
    expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer k');
  });

  it('sem saldo vira 402 (para cair na Kie)', async () => {
    const r = await enviarParaSalpx({ prompt: 'p', tags: 't' }, env, resp({ code: 'error', message: 'insufficient quota' }, 403));
    expect(r).toMatchObject({ ok: false, status: 402 });
  });

  it('sem chave não chama nada', async () => {
    const f = vi.fn();
    expect(await enviarParaSalpx({}, {}, f)).toMatchObject({ ok: false, status: 500 });
    expect(f).not.toHaveBeenCalled();
  });

  it('resultado pronto vira faixas que o resto do sistema entende', async () => {
    const corpo = {
      code: 'success',
      data: {
        status: 'SUCCESS',
        clips: {
          'a1b2c3d4-0000-0000-0000-000000000001': { audio_url: 'https://cdn1.suno.ai/a.mp3', image_url: 'https://cdn2.suno.ai/a.jpg', title: 'Para Ana', text: 'letra', metadata: { duration: 180, tags: 'sertanejo' } },
          'a1b2c3d4-0000-0000-0000-000000000002': { audio_url: 'https://cdn1.suno.ai/b.mp3', title: 'Para Ana', metadata: { duration: 175 } },
        },
      },
    };
    const r = await consultarSalpx('task_123', env, resp(corpo));
    expect(r.estado).toBe('pronto');
    const faixas = extractAudioTracks(r.resultado);
    expect(faixas.map((t) => t.audio_url)).toEqual(['https://cdn1.suno.ai/a.mp3', 'https://cdn1.suno.ai/b.mp3']);
  });

  it('em andamento e falha', () => {
    expect(normalizarResultadoSalpx({ data: { status: 'IN_PROGRESS', progress: '40%', clips: {} } }, 't').estado).toBe('gerando');
    expect(normalizarResultadoSalpx({ data: { status: 'FAILURE', fail_reason: 'moderação' } }, 't')).toMatchObject({ estado: 'falhou', motivo: 'moderação' });
    // SUCCESS sem áudio ainda não é pronto
    expect(normalizarResultadoSalpx({ data: { status: 'SUCCESS', clips: { x: { audio_url: '' } } } }, 't').estado).toBe('gerando');
  });

  it('erro HTTP na consulta não lança', async () => {
    expect(await consultarSalpx('t', env, resp({}, 500))).toMatchObject({ estado: 'erro', http: 500 });
  });
});
