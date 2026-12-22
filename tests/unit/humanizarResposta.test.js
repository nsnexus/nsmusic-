import { describe, it, expect } from 'vitest';
import { acrescentarAoHistorico, humanizarResposta } from '@/lib/humanizarResposta.js';

describe('humanizarResposta', () => {
  it('mantém no máximo 8 turnos recentes no histórico', () => {
    let h = [];
    for (let i = 1; i <= 10; i += 1) {
      h = acrescentarAoHistorico(h, i % 2 ? 'cliente' : 'atendente', `msg ${i}`);
    }
    expect(h).toHaveLength(8);
    expect(h[0].texto).toBe('msg 3');
    expect(h[7].texto).toBe('msg 10');
  });

  it('usa a resposta natural da IA quando preserva as URLs obrigatórias', async () => {
    const r = await humanizarResposta({
      mensagemCliente: 'não achei onde baixa',
      objetivo: 'mande o link do pedido',
      fatos: 'Link: https://nsmusic.ia.br/entrega?orderId=abc',
      fallback: 'Seu link é https://nsmusic.ia.br/entrega?orderId=abc',
      completar: async () => 'É bem tranquilo! Só abrir https://nsmusic.ia.br/entrega?orderId=abc e tocar em baixar. 😊',
    });
    expect(r).toContain('É bem tranquilo!');
    expect(r).toContain('https://nsmusic.ia.br/entrega?orderId=abc');
  });

  it('volta para o texto padrão se a IA omitir uma URL obrigatória ou falhar', async () => {
    const fallback = 'Seu link é https://nsmusic.ia.br/entrega?orderId=abc';
    const semLink = await humanizarResposta({
      mensagemCliente: 'cadê?',
      objetivo: 'mande o link',
      fallback,
      completar: async () => 'Já te ajudo, só abrir seu pedido lá!',
    });
    expect(semLink).toBe(fallback);

    const erro = await humanizarResposta({
      mensagemCliente: 'cadê?',
      objetivo: 'mande o link',
      fallback,
      completar: async () => { throw new Error('timeout'); },
    });
    expect(erro).toBe(fallback);
  });
});
