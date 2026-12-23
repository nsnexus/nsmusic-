// Converte descrições livres de estilo/clima (ex.: "gospel mais emocionante", "louvor só violão e
// voz bem calmo", "bachata lenta") em tags musicais em inglês no formato ideal para a Suno — sem
// travar o cliente numa lista fechada de estilos.
//
// Fica em módulo separado (server-only) para nunca puxar gemini.js / SDK do Gemini para o bundle
// do navegador (src/lib/sunoPayload.js é importado pelo client em /criar).

import { runTextCompletion } from './gemini.js';
import { buildSunoPayload, estiloEstaNoCatalogo, climaEstaNoCatalogo, VOICE_TAGS } from './sunoPayload.js';

// Limite seguro abaixo dos tetos da Salpx (900) e da Kie/voz clonada (1000).
const MAX_TAGS_CHARS = 450;

// Termos que o filtro da Suno confunde com nome de artista/banda e recusa a geração inteira
// (ex.: "skank" no reggae, relatado em 21/09/2026).
const TERMOS_BLOQUEADOS = [/\bskank\w*\b/gi];

const SYSTEM_PROMPT = `You are a music producer specializing in Suno AI style prompts.
Convert the client's freeform Portuguese music request into the best possible Suno style tags line.

Strict output rules:
- Output ONLY a single line of comma-separated English musical descriptors. No explanations, no quotes, no markdown, no bullets.
- Describe: genre/subgenre (keep Brazilian genre names when relevant, e.g. "sertanejo universitário", "forró", "pagode", "brega funk", "gospel worship", "carimbó"), specific instrumentation, groove/beat, tempo, emotional mood/dynamics, vocal character/gender matching the requested voice, and production polish.
- If the client's style description already contains a mood, energy, or feel qualifier (e.g., "gospel mais emocionante", "bem calmo", "animado"), prioritize THAT over the separate/previous mood field.
- Keep it concise and punchy (roughly 120 to 280 characters total).
- Always end with: brazilian portuguese lyrics, studio quality
- NEVER mention any artist, singer, composer, or band name (not even as "in the style of").
- NEVER use the word "skank" (for reggae use "guitar chords on the offbeat, one drop drum groove").`;

function resolverVozTag(formData = {}) {
  let voice = String(formData.voiceType || '').toLowerCase().trim();
  if (voice === 'minha_voz' || voice === 'solo' || !voice) {
    if (formData.customVoiceGender === 'female' || formData.voiceGender === 'female' || formData.isFemaleVoice || formData.generoVoz === 'feminina') {
      voice = 'feminina';
    } else if (formData.customVoiceGender === 'male' || formData.voiceGender === 'male' || formData.isMaleVoice || formData.generoVoz === 'masculina') {
      voice = 'masculina';
    }
  }
  return VOICE_TAGS[voice] || (voice && voice !== 'solo' && voice !== 'minha_voz' ? `${voice} vocal` : '');
}

/**
 * Limpa a resposta da IA para garantir uma linha de tags segura para todos os provedores Suno
 * (Unifically, Kie, Salpx e worker local).
 */
export function sanitizarTagsSuno(raw) {
  let texto = String(raw || '')
    .replace(/```[a-z]*/gi, '')
    .replace(/```/g, '')
    .replace(/["'“”`]+/g, '')
    .replace(/[\r\n]+/g, ', ')
    .replace(/^(?:style|tags|prompt)\s*:\s*/i, '');

  for (const rx of TERMOS_BLOQUEADOS) {
    texto = texto.replace(rx, '');
  }

  const vistas = new Set();
  const partes = [];
  for (const item of texto.split(',')) {
    const limpa = item.replace(/\s+/g, ' ').trim();
    if (!limpa) continue;
    const chave = limpa.toLowerCase();
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    partes.push(limpa);
  }

  if (partes.length === 0) return '';

  const sufixo = 'brazilian portuguese lyrics, studio quality';
  const semSufixo = partes.filter((p) => {
    const l = p.toLowerCase();
    return l !== 'brazilian portuguese lyrics' && l !== 'studio quality';
  });

  if (semSufixo.length === 0) return '';

  const maxCorpo = MAX_TAGS_CHARS - sufixo.length - 2;
  let corpo = '';
  for (const p of semSufixo) {
    const prox = corpo ? `${corpo}, ${p}` : p;
    if (prox.length > maxCorpo) break;
    corpo = prox;
  }

  if (!corpo || corpo.length < 6) return '';
  return `${corpo}, ${sufixo}`;
}

/**
 * Traduz o estilo/clima livres do pedido em tags em inglês para a Suno via GPT (com failover Gemini).
 * Devolve '' se a IA falhar ou retornar saída inutilizável — quem chama faz fallback para buildSunoPayload.
 */
export async function gerarTagsSunoComIA(pedido = {}, env = {}, deps = {}) {
  const estilo = String(pedido.musicStyle || '').trim();
  const clima = String(pedido.musicMood || '').trim();
  if (!estilo && !clima) return '';

  const voz = resolverVozTag(pedido);
  const ocasiao = String(pedido.occasion || '').trim();

  const linhas = [
    estilo ? `Client style request (Portuguese, freeform): ${estilo}` : '',
    clima ? `Order mood field (Portuguese, lower priority if style already specifies feel): ${clima}` : '',
    voz ? `Vocal requirement: ${voz}` : '',
    ocasiao ? `Occasion context (optional subtle vibe): ${ocasiao}` : '',
  ].filter(Boolean).join('\n');

  const completar = deps.runTextCompletion || runTextCompletion;
  try {
    const resposta = await completar(SYSTEM_PROMPT, linhas, env);
    return sanitizarTagsSuno(resposta);
  } catch (err) {
    console.warn('[sunoStylePrompt] Falha ao traduzir estilo com IA:', err?.message || err);
    return '';
  }
}

/**
 * Monta as tags finais para a Suno em uma mudança de estilo/clima:
 * - Se estilo e clima já estiverem exatamente no catálogo testado (STYLE_TAGS / MOOD_TAGS),
 *   usa buildSunoPayload (instantâneo, zero custo, tags já calibradas).
 * - Se qualquer um vier livre (ex.: "gospel mais emocionante", "bachata lenta"), chama o GPT
 *   para gerar as melhores tags em inglês — com fallback garantido para buildSunoPayload.
 */
export async function montarTagsSuno(pedido = {}, env = {}, deps = {}) {
  const fallback = buildSunoPayload(pedido);
  const estilo = String(pedido.musicStyle || '').trim();
  const clima = String(pedido.musicMood || '').trim();

  const estiloLivre = Boolean(estilo) && !estiloEstaNoCatalogo(estilo);
  const climaLivre = Boolean(clima) && !climaEstaNoCatalogo(clima);

  if (!estiloLivre && !climaLivre) {
    return fallback;
  }

  const tagsIA = await gerarTagsSunoComIA(pedido, env, deps);
  if (tagsIA) {
    return { prompt: fallback.prompt, tags: tagsIA, geradoPorIA: true };
  }
  return fallback;
}
