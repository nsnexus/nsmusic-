import { describe, it, expect } from 'vitest';
import { cpfValido, mascararCpf, normalizarConfigNfse } from '../../src/lib/nfse.js';

describe('nfse', () => {
  it('valida e mascara CPF', () => {
    expect(cpfValido('529.982.247-25')).toBe(true);
    expect(cpfValido('52998224724')).toBe(false);
    expect(cpfValido('00000000000')).toBe(false);
    expect(mascararCpf('52998224725')).toBe('***.982.247-**');
    expect(mascararCpf('123')).toBe('');
  });

  it('normaliza campos e ignora os desconhecidos', () => {
    const { campos, erros } = normalizarConfigNfse({ cnpj: '12.345.678/0001-95', codigo_tributacao_nacional: '13.02.01', percentual_tributos_sn: '6,5', ultimo_numero: 999, hack: 1 });
    expect(erros).toEqual([]);
    expect(campos).toEqual({ cnpj: '12345678000195', codigo_tributacao_nacional: '130201', percentual_tributos_sn: 6.5 });
  });

  it('recusa formatos errados', () => {
    const { erros } = normalizarConfigNfse({ cnpj: '123', codigo_municipio: '15', atraso_minutos: 5000, op_simp_nac: 9 });
    expect(erros.length).toBe(4);
  });

  it('ligar exige CNPJ e cTribNac; marca emitir_desde só na primeira vez', () => {
    expect(normalizarConfigNfse({ ativo: true }, {}).erros.length).toBe(2);
    const ok = normalizarConfigNfse({ ativo: true }, { cnpj: '12345678000195', codigo_tributacao_nacional: '130201' });
    expect(ok.erros).toEqual([]);
    expect(ok.campos.emitir_desde).toBeTruthy();
    const religar = normalizarConfigNfse({ ativo: true }, { cnpj: '12345678000195', codigo_tributacao_nacional: '130201', emitir_desde: '2026-12-01T00:00:00Z' });
    expect(religar.campos.emitir_desde).toBeUndefined();
  });
});
