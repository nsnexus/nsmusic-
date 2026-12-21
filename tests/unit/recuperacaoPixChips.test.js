import { describe, it, expect } from 'vitest';
import { textoRecuperacaoPix } from '@/lib/abandonedPixRecovery';

describe('recuperação de Pix pelos chips', () => {
  it('texto variado com o homenageado e o link do pedido', () => {
    for (let i = 0; i < 15; i++) {
      const t = textoRecuperacaoPix({ nome: 'Ana', homenageado: 'Célia', link: 'https://nsmusic.ia.br/entrega?orderId=x' });
      expect(t).toContain('*Célia*');
      expect(t).toContain('https://nsmusic.ia.br/entrega?orderId=x');
    }
  });
});
