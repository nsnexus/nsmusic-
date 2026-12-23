import { it, expect } from 'vitest';
import { ehAgradecimento } from '@/lib/atendimentoChip.js';

it('elogio de verdade é agradecimento; "Emocionante" sozinho é um clima', () => {
  for (const t of ['Me emocionei', 'fiquei emocionada', 'me emocionou muito', 'obrigada!', 'chorei']) expect(ehAgradecimento(t)).toBe(true);
  for (const t of ['Emocionante', 'mais emocional', 'quero emocionante']) expect(ehAgradecimento(t)).toBe(false);
});
