import { describe, it, expect, vi } from 'vitest';
import { atualizarFormasDePagamento, conhecimentoPadrao } from '@/lib/atendenteConhecimento';
import { conversar } from '@/lib/personaWhatsapp';
import { PERSONA_PADRAO } from '@/lib/personaConfig';

describe('a Lia sabe que aceita cartão (31/12/2026)', () => {
  it('o conhecimento padrão não diz mais "Só Pix"', () => {
    expect(conhecimentoPadrao()).not.toMatch(/só pix/i);
    expect(conhecimentoPadrao()).toContain('Pix ou cartão de crédito');
  });

  it('corrige o texto antigo salvo no painel e preserva o resto', () => {
    const t = atualizarFormasDePagamento('PREÇOS (Pix)\n- Só a música: R$ 9,99\n\nPAGAMENTO\n- Só Pix. A confirmação é automática em segundos, conferida direto no banco.\n- Minha regra.');
    expect(t).not.toMatch(/só pix/i);
    expect(t).toContain('- Pix ou cartão de crédito');
    expect(t).toContain('- Só a música: R$ 9,99');
    expect(t).toContain('- Minha regra.');
    expect(atualizarFormasDePagamento(t)).toBe(t);
  });

  it('a regra de cartão vai para a IA, e o cartão recusado chega explicado', async () => {
    const ia = vi.fn()
      .mockResolvedValueOnce({ resposta: '', acao: { nome: 'conferir_pagamento', args: {} } })
      .mockResolvedValueOnce({ resposta: 'O cartão foi recusado, quer tentar de novo?', acao: null });
    const pedido = { id: 'ped1', honoreeName: 'Ana', paymentStatus: 'AGUARDANDO_PAGAMENTO' };
    await conversar({ mensagens: ['Cartão de crédito'], pedidos: [pedido] }, {}, {
      ia, persona: PERSONA_PADRAO, conhecimento: '', conferirPagamento: async () => ({ ok: true, estado: 'ainda_nao_pago', cartao: 'recusado' }),
    });
    expect(ia.mock.calls[0][0]).toContain('NUNCA diga que é só Pix');
    expect(ia.mock.calls[1][1]).toContain('RECUSADA');
  });
});
