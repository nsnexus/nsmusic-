import { describe, it, expect, vi } from 'vitest';
import { pedirFrase, mensagemDeVoz, motivoDaRecusa, FraseRecusada } from '@/lib/fraseDeVoz.js';

const r = (d, status = 200) => new Response(JSON.stringify(d), { status });

describe('frase de confirmação da voz', () => {
  it('pede tarefa nova e espera a frase', async () => {
    const f = vi.fn().mockResolvedValueOnce(r({ taskId: 'nova' })).mockResolvedValueOnce(r({ state: 'waiting' })).mockResolvedValueOnce(r({ phrase: 'Olá mundo' }));
    expect(await pedirFrase('https://x/a.wav', 30, { fetchImpl: f, espera: 0 })).toEqual({ taskId: 'nova', frase: 'Olá mundo' });
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ action: 'request_phrase', voiceUrl: 'https://x/a.wav', vocalEnd: 30 });
    expect(f.mock.calls[1][0]).toContain('taskId=nova');
  });
  it('mostra o motivo do servidor, não a frase genérica', async () => {
    const f = vi.fn().mockResolvedValueOnce(r({ error: 'Muitas tentativas seguidas. Espere 1 minuto e tente de novo.' }, 429));
    await expect(pedirFrase('u', 30, { fetchImpl: f, espera: 0 })).rejects.toThrow('Espere 1 minuto');
  });
  it('erro do navegador vira texto simples; texto em inglês da Kie não aparece', () => {
    expect(mensagemDeVoz(new TypeError('Failed to fetch'))).toMatch(/Tente novamente em instantes/);
    expect(mensagemDeVoz(new FraseRecusada(motivoDaRecusa('Verification phrase does not match')))).toBe('A IA não reconheceu a leitura da frase.');
    expect(motivoDaRecusa('Phrase expired')).toMatch(/venceu/);
  });
});
