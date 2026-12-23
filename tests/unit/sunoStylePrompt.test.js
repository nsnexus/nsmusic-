import { describe, it, expect, vi } from 'vitest';
import { sanitizarTagsSuno, montarTagsSuno, gerarTagsSunoComIA } from '@/lib/sunoStylePrompt';

describe('sanitizarTagsSuno', () => {
  it('limpa aspas, quebras de linha, prefixos e duplicatas e garante sufixo padrão', () => {
    const out = sanitizarTagsSuno('style: "brazilian gospel worship\nsoft piano, Soft Piano, choir backing"');
    expect(out).toBe('brazilian gospel worship, soft piano, choir backing, brazilian portuguese lyrics, studio quality');
  });

  it('remove termo bloqueado pela Suno ("skank")', () => {
    const out = sanitizarTagsSuno('brazilian reggae, skank guitar, one drop drums, warm bass');
    expect(out.toLowerCase()).not.toContain('skank');
    expect(out).toContain('brazilian reggae');
    expect(out).toContain('one drop drums');
  });

  it('respeita o limite máximo de 450 caracteres sem cortar tag pela metade', () => {
    const tagsLongas = Array.from({ length: 40 }, (_, i) => `acoustic instrument tag ${i}`).join(', ');
    const out = sanitizarTagsSuno(tagsLongas);
    expect(out.length).toBeLessThanOrEqual(450);
    expect(out.endsWith('brazilian portuguese lyrics, studio quality')).toBe(true);
    expect(out).not.toMatch(/,\s*,/);
  });

  it('devolve string vazia para resposta inválida ou só com sufixo', () => {
    expect(sanitizarTagsSuno('')).toBe('');
    expect(sanitizarTagsSuno('brazilian portuguese lyrics, studio quality')).toBe('');
    expect(sanitizarTagsSuno('"""  \n  """')).toBe('');
  });
});

describe('gerarTagsSunoComIA', () => {
  it('envia o pedido livre, o gênero da voz e prioridade do feel sobre o clima antigo', async () => {
    const runTextCompletion = vi.fn(async () => 'brazilian gospel worship, soft piano, swelling strings, soaring female lead vocal, slow emotional build');
    const tags = await gerarTagsSunoComIA({
      musicStyle: 'gospel mais emocionante',
      musicMood: 'Alegre',
      voiceType: 'feminina',
      occasion: 'Aniversário',
    }, {}, { runTextCompletion });

    expect(runTextCompletion).toHaveBeenCalledTimes(1);
    const [sys, user] = runTextCompletion.mock.calls[0];
    expect(sys).toMatch(/prioritize THAT/i);
    expect(sys).toMatch(/skank/i);
    expect(user).toContain('gospel mais emocionante');
    expect(user).toContain('female lead vocal');
    expect(user).toContain('Alegre');
    expect(tags).toBe('brazilian gospel worship, soft piano, swelling strings, soaring female lead vocal, slow emotional build, brazilian portuguese lyrics, studio quality');
  });

  it('devolve vazio quando a IA falha (não quebra a geração)', async () => {
    const runTextCompletion = vi.fn(async () => { throw new Error('timeout'); });
    const tags = await gerarTagsSunoComIA({ musicStyle: 'bachata lenta' }, {}, { runTextCompletion });
    expect(tags).toBe('');
  });
});

describe('montarTagsSuno', () => {
  it('estilo e clima exatos do catálogo NÃO chamam a IA (caminho rápido calibrado)', async () => {
    const runTextCompletion = vi.fn();
    const res = await montarTagsSuno({
      lyrics: 'minha letra',
      musicStyle: 'Reggae',
      musicMood: 'Alegre',
      voiceType: 'masculina',
    }, {}, { runTextCompletion });

    expect(runTextCompletion).not.toHaveBeenCalled();
    expect(res.geradoPorIA).toBeUndefined();
    expect(res.tags).toContain('offbeat');
    expect(res.tags).toContain('one drop');
    expect(res.prompt).toBe('minha letra');
  });

  it('estilo livre ("gospel mais emocionante") chama a IA e devolve as tags em inglês', async () => {
    const runTextCompletion = vi.fn(async () => 'brazilian gospel worship, warm piano and strings, cinematic emotional build, heartfelt male lead vocal');
    const res = await montarTagsSuno({
      lyrics: 'minha letra',
      musicStyle: 'gospel mais emocionante',
      musicMood: 'Alegre',
      voiceType: 'masculina',
    }, {}, { runTextCompletion });

    expect(runTextCompletion).toHaveBeenCalledTimes(1);
    expect(res.geradoPorIA).toBe(true);
    expect(res.tags).toContain('brazilian gospel worship');
    expect(res.tags).toContain('brazilian portuguese lyrics, studio quality');
    expect(res.tags).not.toContain('gospel mais emocionante');
  });

  it('clima livre com estilo do catálogo também chama a IA', async () => {
    const runTextCompletion = vi.fn(async () => 'sertanejo, slow acoustic guitar, weeping accordion, deeply nostalgic melancholic ballad, male lead vocal');
    const res = await montarTagsSuno({
      lyrics: 'x',
      musicStyle: 'Sertanejo',
      musicMood: 'bem lento e sofrido',
      voiceType: 'masculina',
    }, {}, { runTextCompletion });

    expect(runTextCompletion).toHaveBeenCalledTimes(1);
    expect(res.geradoPorIA).toBe(true);
    expect(res.tags).toContain('deeply nostalgic melancholic ballad');
  });

  it('fallback automático para buildSunoPayload se a IA falhar', async () => {
    const runTextCompletion = vi.fn(async () => { throw new Error('openai 500'); });
    const res = await montarTagsSuno({
      lyrics: 'minha letra',
      musicStyle: 'gospel mais emocionante',
      voiceType: 'feminina',
    }, {}, { runTextCompletion });

    expect(res.geradoPorIA).toBeUndefined();
    expect(res.tags).toContain('gospel mais emocionante');
    expect(res.tags).toContain('female lead vocal');
    expect(res.prompt).toBe('minha letra');
  });
});
