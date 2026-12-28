import { describe, expect, it } from 'vitest';
import { prepararVozes, vozesDaLetra } from '../../src/lib/dueto.js';
import { montarPromptDaLetra } from '../../src/lib/letraPrompt.js';
import { buildSunoPayload } from '../../src/lib/sunoPayload.js';
import { letraComparavel } from '../../src/lib/agentTools.js';

const letra = '[Verso 1 - Voz Feminina]\nMeu amor\n[Refrão - Juntos]\nA gente (oh)\n[Verso 2 - Voz Masculina]\nMinha vida\n[Refrão Final]\nFim';
const tags = (voiceType, musicStyle = 'Pop') => buildSunoPayload({ musicStyle, musicMood: 'Alegre', voiceType }).tags;

describe('dueto: quem canta cada parte', () => {
  it('no dueto a marca vai em inglês e diz quem começa', () => {
    const r = prepararVozes({ prompt: letra, tags: tags('dueto') });
    expect(r.prompt).toContain('[Verso 1 - Female Vocal]\nMeu amor');
    expect(r.prompt).toContain('[Refrão - Male and Female Duet]');
    expect(r.prompt).toContain('[Verso 2 - Male Vocal]');
    expect(r.prompt).toContain('[Refrão Final]\nFim');
    expect(r.tags).toContain('female vocalist sings first');
    // reenvio (retentativa) não duplica nada
    expect(prepararVozes(r)).toEqual(r);
  });
  it('fora do dueto, ou com voz clonada, as marcas saem', () => {
    for (const p of [{ tags: tags('feminina') }, { tags: tags('masculina', 'Sertanejo Raiz') }, { tags: tags('dueto'), vozClonada: true }]) {
      const r = prepararVozes({ prompt: letra, ...p });
      expect(r.prompt).toContain('[Verso 1]\nMeu amor');
      expect(r.prompt).not.toMatch(/Voz|Vocal|Juntos/);
      expect(r.tags).toBe(p.tags);
    }
  });
  it('letra sem marca (colada pelo cliente) passa igual', () => {
    const p = { prompt: '[Verso 1]\nOi - voz feminina\n', tags: tags('dueto') };
    expect(prepararVozes(p)).toEqual(p);
  });
  it('a IA só recebe as regras quando a voz é dueto', () => {
    const d = { honoreeName: 'João', customerName: 'Maria', relationship: 'Marido', story: 'x' };
    expect(montarPromptDaLetra({ ...d, voiceType: 'dueto' })).toContain('[Refrão - Juntos]');
    const solo = montarPromptDaLetra({ ...d, voiceType: 'feminina' });
    expect(solo).not.toContain('Juntos]');
    expect(solo).toContain('[Verso 1]\n[Pré-Refrão]\n[Refrão]');
  });
  it('trocar só a voz das partes conta como mudança na letra', () => {
    expect(vozesDaLetra(letra)).toEqual(['feminina', 'juntos', 'masculina']);
    expect(letraComparavel(letra.replace('Voz Feminina', 'Voz Masculina'))).not.toBe(letraComparavel(letra));
  });
});
