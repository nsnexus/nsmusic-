import { describe, it, expect } from 'vitest';
import { explicarFalhaGeracao } from '@/lib/motivoFalhaGeracao';

describe('explicarFalhaGeracao', () => {
  it('traduz os dois provedores', () => {
    expect(explicarFalhaGeracao('kie_429 | salpx_402: Salpx recusou: insufficient balance'))
      .toBe('Kie: sem crédito / saldo · Salpx: sem crédito / saldo (Salpx recusou: insufficient balance)');
  });
  it('failover em andamento', () => {
    expect(explicarFalhaGeracao('kie_500 → tentando salpx')).toBe('Kie: fora do ar (erro do lado deles) · tentando Salpx…');
  });
  it('formato antigo', () => {
    expect(explicarFalhaGeracao('kie_failover_to_salpx_502')).toMatch(/Kie e a reserva falharam/);
  });
  it('texto desconhecido passa como está; vazio vira vazio', () => {
    expect(explicarFalhaGeracao('algo estranho')).toBe('algo estranho');
    expect(explicarFalhaGeracao(null)).toBe('');
  });
});
