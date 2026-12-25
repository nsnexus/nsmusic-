import { describe, it, expect } from 'vitest';
import { fidelidadeDaConfig, camposFidelidadeParaSalvar, FIDELIDADE_VOZ_PADRAO, normalizarPeso } from '../../src/lib/vozFidelidade.js';
import { buildVoiceSongPayload } from '../../src/lib/kieVoice.js';

describe('fidelidade da voz clonada', () => {
  it('sem nada salvo usa o padrão', () => {
    expect(fidelidadeDaConfig({})).toEqual(FIDELIDADE_VOZ_PADRAO);
  });
  it('lê e limita os valores a 0–1 com 2 casas', () => {
    expect(fidelidadeDaConfig({ vozAudioWeight: 0.9, vozStyleWeight: 1.7, vozWeirdness: -1 })).toEqual({ audioWeight: 0.9, styleWeight: 1, weirdness: 0 });
    expect(normalizarPeso('0.456', 0.5)).toBe(0.46);
    expect(normalizarPeso('abc', 0.5)).toBe(0.5);
  });
  it('salva só o que veio do painel', () => {
    expect(camposFidelidadeParaSalvar({ vozAudioWeight: 0.95 })).toEqual({ vozAudioWeight: 0.95 });
    expect(camposFidelidadeParaSalvar({ whatsappSuporte: 'x' })).toEqual({});
  });
  it('reforça a voz feminina na KIE somente quando a tag feminina foi escolhida', () => {
    const mulher = buildVoiceSongPayload({ voiceId: 'v', prompt: 'letra', style: 'Sertanejo, female lead vocal, emotional' }, 'cb');
    expect(mulher.input.persona_model).toBe('voice_persona');
    expect(mulher.input.vocal_gender).toBe('f');
    const homem = buildVoiceSongPayload({ voiceId: 'v', prompt: 'letra', style: 'Sertanejo, male lead vocal' }, 'cb');
    expect(homem.input.vocal_gender).toBe('m');
    const indefinido = buildVoiceSongPayload({ voiceId: 'v', prompt: 'letra', style: 'Sertanejo, acoustic guitar' }, 'cb');
    expect(indefinido.input.vocal_gender).toBeUndefined();
    const dueto = buildVoiceSongPayload({ voiceId: 'v', prompt: 'letra', style: 'male lead vocal, female lead vocal, duet' }, 'cb');
    expect(dueto.input.vocal_gender).toBeUndefined();
  });

  it('o teste de voz do painel manda audio_weight para a Kie', () => {
    const p = buildVoiceSongPayload({ voiceId: 'v', prompt: 'letra' }, 'cb', { audioWeight: 0.9, styleWeight: 0.6, weirdness: 0.1 });
    expect(p.input).toMatchObject({ audio_weight: 0.9, style_weight: 0.6, weirdness_constraint: 0.1, persona_model: 'voice_persona' });
  });
});

describe('tags da voz clonada (10/12/2026)', () => {
  it('o que o cliente disse da própria voz vale mais que as tags da música antiga', () => {
    const p = (generoVoz, style = 'Sertanejo, male lead vocal') => buildVoiceSongPayload({ voiceId: 'v', prompt: 'letra', style, generoVoz }, 'cb').input.vocal_gender;
    expect(p('feminina')).toBe('f');
    expect(p('feminina', 'Sertanejo')).toBe('f');
    expect(p('masculina', 'Sertanejo, female lead vocal')).toBe('m');
    expect(p('qualquer coisa', 'Sertanejo')).toBeUndefined();
  });

  it('tira as tags que descrevem outra voz ou efeitos, mantém o estilo e o gênero vai no campo nativo', async () => {
    const { tagsParaVozClonada, NEGATIVE_TAGS_VOZ_CLONADA } = await import('../../src/lib/kieVoice.js');
    const style = 'Forró, piseiro, joyful swing, emotional, touching, heartfelt, cinematic build, male lead vocal, man singing, brazilian portuguese, powerful vocals, autotune';
    const limpo = tagsParaVozClonada(style);
    expect(limpo).toMatch(/^Forró, piseiro, joyful swing, emotional, touching, heartfelt, cinematic build, brazilian portuguese, natural dry lead vocal/);
    const tags = limpo.split(', ');
    for (const t of ['male lead vocal', 'man singing', 'powerful vocals', 'autotune']) expect(tags).not.toContain(t);
    expect(limpo).toContain('no autotune');
    expect(limpo.length).toBeLessThanOrEqual(1000);

    const p = buildVoiceSongPayload({ voiceId: 'v', prompt: 'letra', style }, 'cb');
    expect(p.input.vocal_gender).toBe('m');
    expect(p.input.style).toBe(limpo);
    expect(p.input.negative_tags).toBe(NEGATIVE_TAGS_VOZ_CLONADA);
  });

  it('não corta tags de gênero musical que só parecem de voz', async () => {
    const { tagsParaVozClonada } = await import('../../src/lib/kieVoice.js');
    expect(tagsParaVozClonada('Sertanejo universitário, acoustic guitar, romantic, women empowerment theme')).toMatch(/^Sertanejo universitário, acoustic guitar, romantic, women empowerment theme, /);
  });
});
