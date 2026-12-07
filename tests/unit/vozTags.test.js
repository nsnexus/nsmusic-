import { describe, it, expect } from 'vitest';
import { vozDasTags, trocarVozNasTags } from '../../src/lib/vozTags.js';

const FEM = 'Sertanejo universitário voz masculina, romantic, tender, loving, female lead vocal, woman singing, brazilian portuguese lyrics, studio quality';

describe('vozTags', () => {
  it('detecta o conflito do caso real (voz masculina digitada + female lead vocal no fim)', () => {
    expect(vozDasTags(FEM)).toMatchObject({ masculina: true, feminina: true, conflito: true });
  });

  it('"female" e "woman" não contam como masculino', () => {
    expect(vozDasTags('pop, female lead vocal, woman singing')).toMatchObject({ masculina: false, feminina: true, conflito: false });
  });

  it('trocar para masculina remove todo vestígio feminino (inclusive "woman singing")', () => {
    const t = trocarVozNasTags(FEM, 'masculina');
    expect(t).toBe('Sertanejo universitário, romantic, tender, loving, male lead vocal, man singing, brazilian portuguese lyrics, studio quality');
    expect(vozDasTags(t)).toMatchObject({ masculina: true, feminina: false, conflito: false });
  });

  it('trocar para feminina remove o masculino', () => {
    const t = trocarVozNasTags('pop, male lead vocal, man singing, brazilian portuguese lyrics', 'feminina');
    expect(t).toBe('pop, female lead vocal, woman singing, brazilian portuguese lyrics');
  });

  it('dueto não é conflito e substitui a voz anterior', () => {
    const t = trocarVozNasTags(FEM, 'dueto');
    expect(t).toContain('duet male and female vocalists');
    expect(t).not.toContain('woman singing');
    expect(vozDasTags(t).conflito).toBe(false);
  });

  it('sem preferência tira toda voz; sem "brazilian portuguese lyrics" acrescenta no fim', () => {
    expect(trocarVozNasTags(FEM, 'nenhuma')).toBe('Sertanejo universitário, romantic, tender, loving, brazilian portuguese lyrics, studio quality');
    expect(trocarVozNasTags('rock, female vocals', 'masculina')).toBe('rock, male lead vocal, man singing');
  });
});
