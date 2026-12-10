import { describe, it, expect, vi } from 'vitest';
import { idsCandidatos, investigarVoz, resumoParaTela } from '@/lib/kieVoiceDiagnostico';

const FRASE = 'd0c6483616f87f9e166c598883547d9c';
const VOZ = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

describe('idsCandidatos', () => {
  it('acha o voiceId dentro do resultJson (texto) e do record-info, sem repetir nem devolver o atual', () => {
    const tarefa = { data: { taskId: FRASE, resultJson: JSON.stringify({ data: { voiceId: VOZ }, resultUrls: [FRASE] }) } };
    const registro = { data: { voiceId: VOZ, status: 'success' } };
    expect(idsCandidatos([tarefa, registro], FRASE)).toEqual([VOZ]);
  });

  it('ignora campos que não são de voz', () => {
    expect(idsCandidatos([{ data: { taskId: VOZ, audioUrl: 'https://x/y.mp3' } }], FRASE)).toEqual([]);
  });
});

describe('investigarVoz', () => {
  it('testa no check-voice o ID que a Kie devolveu e aponta o que funciona', async () => {
    const consultar = vi.fn(async (caminho) => (caminho.startsWith('voice/record-info') ? { data: { voiceId: VOZ } } : { data: { state: 'success' } }));
    const checarVoz = vi.fn(async (id) => id === VOZ);
    const r = await investigarVoz(FRASE, { consultar, checarVoz });
    expect(r.idCorreto).toBe(VOZ);
    expect(r.candidatos).toEqual([{ id: VOZ, disponivel: true }]);
    expect(checarVoz).toHaveBeenCalledTimes(1);
  });

  it('erro numa consulta não derruba a investigação', async () => {
    const consultar = vi.fn(async (caminho) => {
      if (caminho.startsWith('jobs/')) { const e = new Error('not found'); e.providerCode = 404; throw e; }
      return { data: { status: 'fail' } };
    });
    const r = await investigarVoz(FRASE, { consultar, checarVoz: vi.fn() });
    expect(r.idCorreto).toBeNull();
    expect(r.respostasDaKie.tarefa.erro).toMatch(/404/);
  });
});

describe('resumoParaTela', () => {
  it('abre o resultJson e corta textos longos', () => {
    const r = resumoParaTela({ data: { resultJson: JSON.stringify({ a: 'x'.repeat(300) }) } });
    expect(r.data.resultJson.a.length).toBeLessThanOrEqual(161);
  });
});
