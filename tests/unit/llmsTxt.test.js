import { describe, it, expect } from 'vitest';
import { montarLlmsTxt } from '@/lib/llmsTxt';
import { ocasioes } from '@/lib/ocasioes';

describe('/llms.txt', () => {
  const txt = montarLlmsTxt();
  it('usa os preços do catálogo', () => {
    expect(txt).toContain('R$ 9,99');
    expect(txt).toContain('R$ 16,90');
    expect(txt).not.toContain('16,89');
  });
  it('lista todas as páginas de ocasião', () => {
    for (const o of ocasioes) expect(txt).toContain(`/${o.slug}`);
  });
  it('menciona cartão como forma de pagamento', () => {
    expect(txt).toMatch(/Pix ou cartão/);
  });
});
