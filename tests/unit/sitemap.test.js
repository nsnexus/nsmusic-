import { describe, it, expect } from 'vitest';
import sitemap from '@/app/sitemap';
import { ocasioes } from '@/lib/ocasioes';

describe('sitemap', () => {
  it('lista toda página de ocasião e não inventa data de alteração', () => {
    const itens = sitemap();
    const urls = itens.map((i) => i.url);
    for (const o of ocasioes) expect(urls.some((u) => u.endsWith(`/${o.slug}`))).toBe(true);
    expect(itens.every((i) => i.lastModified === undefined)).toBe(true);
  });
});
