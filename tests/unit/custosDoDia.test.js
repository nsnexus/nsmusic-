import { describe, expect, it } from 'vitest';
import { custosDeHoje } from '../../src/lib/custosDoDia.js';

const agora = new Date('2026-12-27T21:40:00-03:00');
const dias = [
  { dia: '2026-12-26', vendas: 100, gasto_kie: 80, gasto_whatsapp: 10 },
  { dia: '2026-12-25', vendas: 100, gasto_kie: 120, gasto_whatsapp: 10 },
  { dia: '2026-12-24', vendas: 50, gasto_kie: 0, gasto_whatsapp: 0 },
];

describe('custo de Kie e WhatsApp de hoje', () => {
  it('conta recente é usada como está', () => {
    expect(custosDeHoje({ gasto_kie: 30, gasto_whatsapp: 3, calculado_em: '2026-12-28T00:30:00Z' }, dias, 200, agora)).toEqual({ gasto_kie: 30, gasto_whatsapp: 3, estimado: false });
  });
  it('sem conta de hoje, estima pela média por venda dos dias contados', () => {
    expect(custosDeHoje(undefined, dias, 200, agora)).toEqual({ gasto_kie: 200, gasto_whatsapp: 20, estimado: true });
  });
  it('conta velha não vira menos do que já foi gasto', () => {
    expect(custosDeHoje({ gasto_kie: 500, gasto_whatsapp: 1, calculado_em: '2026-12-27T12:00:00Z' }, dias, 200, agora)).toEqual({ gasto_kie: 500, gasto_whatsapp: 20, estimado: true });
  });
  it('sem base nenhuma devolve null', () => {
    expect(custosDeHoje(null, [], 10, agora)).toBeNull();
  });
});
