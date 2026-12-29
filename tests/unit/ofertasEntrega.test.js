import { describe, it, expect } from 'vitest';
import { statSync } from 'node:fs';
import { escolherOferta } from '@/lib/ofertasEntrega';
import { conviteDoPedido } from '@/lib/ofertaConvite';
import { occasions } from '../../src/app/criar/wizardOptions';

describe('ofertas da entrega', () => {
  const pago = true;
  it('aniversário de adulto mostra o convite; sem pagamento não mostra nada', () => {
    const o = { occasion: 'Aniversário', relationship: 'Mãe', honoreeName: 'Ana Maria' };
    expect(escolherOferta(o, { pago })).toBe('convite');
    expect(escolherOferta(o, { pago: false })).toBeNull();
    expect(escolherOferta(o, { pago, vistos: ['convite'] })).toBeNull();
    expect(conviteDoPedido(o).titulo).toContain('Ana');
  });
  it('aniversário de criança: livro primeiro, convite na visita seguinte', () => {
    const o = { occasion: 'Aniversário', relationship: 'Filha' };
    expect(escolherOferta(o, { pago })).toBe('livro');
    expect(escolherOferta(o, { pago, vistos: ['livro'] })).toBe('convite');
  });
  it('chá revelação: convite primeiro', () => {
    expect(escolherOferta({ occasion: 'Chá Revelação' }, { pago })).toBe('convite');
  });
  it('homenagem para adulto não mostra oferta', () => {
    expect(escolherOferta({ occasion: 'Homenagem', relationship: 'Pai' }, { pago })).toBeNull();
  });
  it('ocasiões existem no /criar e as imagens existem', () => {
    const ids = occasions.map((o) => o.id);
    for (const occasion of ['Aniversário', 'Chá Revelação', 'Aniv. de Casamento']) {
      expect(ids).toContain(occasion);
      for (const img of conviteDoPedido({ occasion }).imagens) expect(statSync(`public${img}`).size).toBeGreaterThan(1000);
    }
  });
});
