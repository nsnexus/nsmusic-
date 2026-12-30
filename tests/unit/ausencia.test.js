import { describe, it, expect } from 'vitest';
import { normalizarAusencia, foraDoHorario, semAtendente, marcarManual, serveSemAtendente, textoSemAtendente } from '@/lib/ausencia';

const as = (h) => Date.parse(`2026-12-29T${h}:00-03:00`);
const link = 'https://nsmusic.ia.br/entrega?orderId=abc';

describe('sem atendente', () => {
  it('horário que vira a noite, no fuso do Brasil', () => {
    const v = normalizarAusencia(null);
    expect(['22:59', '23:00', '02:00', '07:59', '08:00', '15:00'].map((h) => foraDoHorario(v, as(h)))).toEqual([false, true, true, true, false, false]);
    expect(foraDoHorario({ inicio: '12:00', fim: '14:00' }, as('13:00'))).toBe(true);
    expect(foraDoHorario({ ...v, ligado: false }, as('02:00'))).toBe(false);
    expect(normalizarAusencia({ inicio: '99:00', fim: 'x' })).toMatchObject({ inicio: '23:00', fim: '08:00' });
  });
  it('o botão vale por cima do horário, vence em 12 h e se desfaz quando concorda com ele', () => {
    const saiu = marcarManual(null, true, as('15:00'));
    expect(semAtendente(saiu, as('16:00'))).toBe(true);
    expect(semAtendente({ ...saiu, ligado: false }, as('15:00') + 13 * 3600e3)).toBe(false);
    expect(marcarManual(saiu, false, as('16:00')).manual).toBeNull();
    const acordado = marcarManual(null, false, as('23:30'));
    expect(semAtendente(acordado, as('23:40'))).toBe(false);
    expect(marcarManual(acordado, true, as('23:50')).manual).toBeNull();
  });
  it('texto pronto passa na própria regra e não fala horário', () => {
    expect(serveSemAtendente(textoSemAtendente())).toBe(true);
    expect(serveSemAtendente(textoSemAtendente(link), link)).toBe(true);
  });
  it('barra promessa de hora, falta do aviso e falta do passo a passo', () => {
    expect(serveSemAtendente('No momento não temos atendente, às 8h te respondem')).toBe(false);
    expect(serveSemAtendente('Não tem atendente agora, mas já já te mandam')).toBe(false);
    expect(serveSemAtendente('Vou passar pra equipe resolver!')).toBe(false);
    expect(serveSemAtendente('No momento não temos nenhum atendente disponível, assim que tiver te respondem.')).toBe(true);
    expect(serveSemAtendente('No momento não temos nenhum atendente disponível.', link)).toBe(false);
  });
});
