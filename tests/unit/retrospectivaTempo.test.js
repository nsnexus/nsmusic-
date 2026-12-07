import { describe, it, expect } from 'vitest';
import {
  diffDesde, tempoDecorrido, frasePeriodo, formatarMesAno, formatarDataExtenso, ordenarMomentos,
} from '../../src/lib/retrospectivaTempo.js';

describe('retrospectivaTempo', () => {
  const agora = new Date(2026, 11, 7, 10, 30, 15); // 07/12/2026 10:30:15 local

  it('diffDesde quebra em anos, meses e dias de calendário', () => {
    expect(diffDesde('2021-03-14', agora)).toEqual({ anos: 5, meses: 8, dias: 23 });
    expect(diffDesde('2026-11-30', agora)).toEqual({ anos: 0, meses: 0, dias: 7 });
  });

  it('diffDesde devolve null para data futura ou inválida', () => {
    expect(diffDesde('2030-01-01', agora)).toBeNull();
    expect(diffDesde('abc', agora)).toBeNull();
    expect(diffDesde('', agora)).toBeNull();
  });

  it('frasePeriodo omite partes zeradas e acerta o plural', () => {
    expect(frasePeriodo({ anos: 5, meses: 8, dias: 23 })).toBe('5 anos, 8 meses e 23 dias');
    expect(frasePeriodo({ anos: 1, meses: 0, dias: 1 })).toBe('1 ano e 1 dia');
    expect(frasePeriodo({ anos: 0, meses: 1, dias: 0 })).toBe('1 mês');
    expect(frasePeriodo({ anos: 0, meses: 0, dias: 0 })).toBe('0 dias');
  });

  it('tempoDecorrido conta dias totais e o relógio do dia', () => {
    const d = tempoDecorrido('2026-12-06', agora);
    expect(d.totalDias).toBe(1);
    expect([d.horas, d.minutos, d.segundos]).toEqual([10, 30, 15]);
    expect(d.minutosTotais).toBe(24 * 60 + 10 * 60 + 30);
  });

  it('formata datas em português', () => {
    expect(formatarMesAno('2021-03-14')).toBe('MAR 2021');
    expect(formatarDataExtenso('2021-03-14')).toBe('14 de março de 2021');
    expect(formatarDataExtenso('lixo')).toBe('');
  });

  it('ordenarMomentos põe em ordem cronológica, sem data no fim e descarta vazios', () => {
    const lista = ordenarMomentos([
      { titulo: 'C', data: '2023-01-01' },
      { titulo: 'sem data 1' },
      { titulo: '', texto: '', fotoUrl: '', data: '' },
      { titulo: 'A', data: '2020-05-01' },
      { titulo: 'sem data 2' },
    ]);
    expect(lista.map((m) => m.titulo)).toEqual(['A', 'C', 'sem data 1', 'sem data 2']);
  });
});
