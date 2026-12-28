import { prepararVozes } from './dueto.js';
// https://docs.kie.ai/suno-api/suno-voice-generate
// The validation task is the reusable Voice ID; create-voice only acknowledges submission.
export function readKieJob(payload = {}) {
  const job = payload.data || payload;
  let result = job.resultJson || {};
  if (typeof result === 'string') {
    try { result = JSON.parse(result); } catch { result = {}; }
  }
  const targets = [result.data, result.resultObject, result, job.response?.data, job.response, job];
  const pick = (...keys) => {
    for (const target of targets) {
      if (!target || typeof target !== 'object') continue;
      for (const key of keys) {
        if (typeof target[key] === 'string' && target[key].trim()) return target[key].trim();
      }
    }
    return null;
  };
  return {
    state: String(job.state || job.status || '').toLowerCase(), model: job.model || '', result,
    phrase: pick('verify_phrase_text', 'phrase', 'validation_phrase', 'validationPhrase', 'phrase_text', 'validateInfo'),
    verifyPhraseId: pick('verify_phrase_id', 'verifyPhraseId'),
    voiceRecordingId: pick('voice_recording_id', 'voiceRecordingId'),
    accountId: pick('account_id', 'accountId', 'suno_user_id'),
    linkedVoiceId: Array.isArray(result.resultUrls) ? result.resultUrls[0] : null,
    failMsg: job.failMsg || job.errorMessage || null, progress: job.progress || 0,
  };
}

// Voz clonada: tags que descrevem OUTRA voz ou efeitos na voz fazem a Suno "cantar por cima" do
// timbre do cliente (homem/mulher cantando, voz potente, coro, dueto, autotune...). O gênero vai
// pelo campo nativo vocal_gender; o resto sai das tags e entra em negative_tags (10/12/2026).
const TAG_DE_VOZ = /\b(?:(?:male|female|man|woman|men|women|boy|girl|kid|child)\b[^,]*\b(?:vocals?|vocalist|singer|singing|voice)|vocals?\s+(?:male|female)|(?:powerful|soaring|belting|raspy|breathy|husky|operatic|angelic|soulful|smooth|gritty|nasal)\s+(?:vocals?|voice)|choir|chorus vocals|duet|harmon(?:y|ies)|backing vocals?|auto-?tune|vocoder|vocal (?:effects?|chops|processing)|pitch correct\w*|falsetto|man singing|woman singing)\b/i;

export const TAGS_VOZ_NATURAL = 'natural dry lead vocal, clear upfront vocals, unprocessed voice, no autotune, close-mic intimate vocal, single lead vocalist';
export const NEGATIVE_TAGS_VOZ_CLONADA = 'autotune, auto-tune, pitch correction, vocoder, vocal effects, heavy reverb, echo on vocals, choir, backing vocals, harmonies, duet, vocal chops, distorted vocals, robotic voice';

/** Limpa as tags de estilo para a voz clonada e acrescenta as de voz natural (até 1000 caracteres). */
export function tagsParaVozClonada(style = '') {
  const partes = String(style || '').split(',').map((t) => t.trim()).filter(Boolean);
  const vistas = new Set();
  const limpas = [];
  for (const t of [...partes.filter((t) => !TAG_DE_VOZ.test(t)), ...TAGS_VOZ_NATURAL.split(',').map((t) => t.trim())]) {
    const k = t.toLowerCase();
    if (vistas.has(k)) continue;
    vistas.add(k);
    limpas.push(t);
  }
  let out = '';
  for (const t of limpas) {
    const prox = out ? `${out}, ${t}` : t;
    if (prox.length > 1000) break;
    out = prox;
  }
  return out;
}

/** 'feminina' | 'masculina' | null, só o que o cliente marcou. */
export const generoValido = (v) => (['feminina', 'masculina'].includes(v) ? v : null);

export function buildVoiceSongPayload({ voiceId, prompt, generoVoz = null, style = 'Acoustic Pop', title = 'Música com minha voz' }, callBackUrl, fidelidade = null) {
  const fid = fidelidade || { audioWeight: 0.85, styleWeight: 0.85, weirdness: 0.20 };
  // Se o admin marcou Feminina/Masculina nas Tags, reforçar essa preferência no campo
  // nativo da KIE. Não inferir gênero de nome ou de idade; sem marcação, omitir.
  const femaleRequested = /\bfemale\s+(?:lead\s+)?(?:vocal(?:s|ist)?|singer)\b/i.test(style);
  const maleRequested = /\bmale\s+(?:lead\s+)?(?:vocal(?:s|ist)?|singer)\b/i.test(style);
  // O que o cliente disse da própria voz vale mais que as tags, que podem ser da música antiga
  // cantada por outra pessoa (24/12/2026: cliente mulher recebeu voz de homem).
  const marcado = generoValido(generoVoz);
  const vocalGender = marcado ? (marcado === 'feminina' ? 'f' : 'm') : femaleRequested && !maleRequested ? 'f' : maleRequested && !femaleRequested ? 'm' : null;
  return {
    model: 'ai-music-api/generate', callBackUrl,
    input: {
      custom_mode: true, instrumental: false, model: 'V6', lyrics: prepararVozes({ prompt, tags: style, vozClonada: true }).prompt, style: tagsParaVozClonada(style),
      negative_tags: NEGATIVE_TAGS_VOZ_CLONADA,
      title: String(title).substring(0, 80), persona_id: voiceId, persona_model: 'voice_persona',
      audio_weight: fid.audioWeight, style_weight: fid.styleWeight, weirdness_constraint: fid.weirdness,
      ...(vocalGender ? { vocal_gender: vocalGender } : {}),
    },
  };
}

export function readKieSongTracks(job) {
  const result = job.result;
  if (Array.isArray(result)) return result;
  const tracks = result?.data || result?.response?.data || result?.tracks || result?.sunoData || result?.resultUrls;
  return Array.isArray(tracks) ? tracks : [];
}
