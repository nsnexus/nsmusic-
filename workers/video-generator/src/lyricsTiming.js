// Letra sincronizada palavra por palavra.
//
// Os tempos saem do Whisper rodando na própria VPS (faster-whisper em CPU, ver
// scripts/whisper_words.py) — nenhuma chamada a serviço de fora (nem Kie, nem OpenAI). No
// karaokê ele escuta a faixa só de voz que o Demucs separa, o que melhora bastante o
// reconhecimento; no vídeo de fotos escuta a música inteira.
//
// O TEXTO exibido é sempre a letra oficial do pedido (order.lyrics). Os tempos vindos do áudio
// são só "âncoras": alinhamos as palavras reconhecidas com as palavras da letra oficial (LCS) e
// interpolamos as que o reconhecimento perdeu. Assim nome próprio, acento e pontuação saem
// exatamente como o cliente aprovou.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './karaokeRenderer.js';

const WHISPER_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'whisper_words.py');

/** Normaliza uma palavra para comparação: minúsculas, sem acento, só letras e números. */
export function normalizeWord(word) {
  return String(word || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Quebra a letra oficial em linhas (ignora marcações de seção como [Refrão] e linhas vazias).
 * Cada linha vira uma lista de palavras na grafia original.
 */
export function parseLyricsLines(lyrics) {
  return String(lyrics || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^\[.*\]$/.test(l) && !/^\(.*\)$/.test(l))
    // "uai...Era" (frases coladas) vira duas palavras.
    .map((l) => l.replace(/\[[^\]]*\]/g, ' ').replace(/(\p{Ll}[.!?…]+)(?=\p{Lu})/gu, '$1 ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((text) => ({ text, words: text.split(' ').filter(Boolean) }));
}

/**
 * Converte a lista de palavras com tempo (Whisper) em tokens simples {w, s, e}.
 * Se um item vier com marcação ("[Verse]") ou várias palavras, tiramos as marcações e
 * dividimos o tempo igualmente entre os pedaços.
 */
export function toTimedTokens(items, { wordKey = 'word', startKey = 'start', endKey = 'end' } = {}) {
  const tokens = [];
  for (const it of items || []) {
    if (!it || it.success === false) continue;
    const s = Number(it[startKey]);
    const e = Number(it[endKey]);
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
    const parts = String(it[wordKey] || '')
      .replace(/\[[^\]]*\]/g, ' ')
      .split(/\s+/)
      .filter((p) => normalizeWord(p));
    if (!parts.length) continue;
    const span = Math.max(0.05, e - s);
    parts.forEach((p, i) => {
      tokens.push({ w: p, s: s + (span * i) / parts.length, e: s + (span * (i + 1)) / parts.length });
    });
  }
  return tokens.sort((a, b) => a.s - b.s);
}

/** Pares (i, j) da maior subsequência comum entre duas listas de palavras normalizadas. */
function lcsPairs(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] && a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] && a[i] === b[j]) { pairs.push([i, j]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/**
 * Alinha a letra oficial com os tokens que têm tempo.
 * Retorna [{ text, words: [{ w, s, e }] }] — uma entrada por linha da letra.
 */
export function alignLyricsToTokens(lyrics, tokens) {
  const lines = parseLyricsLines(lyrics);
  const flat = [];
  lines.forEach((line, li) => line.words.forEach((w) => flat.push({ li, w })));
  if (!flat.length || !tokens?.length) return [];

  const times = new Array(flat.length).fill(null);
  const pairs = lcsPairs(flat.map((x) => normalizeWord(x.w)), tokens.map((t) => normalizeWord(t.w)));
  for (const [i, j] of pairs) times[i] = { s: tokens[j].s, e: tokens[j].e };

  // Trechos sem correspondência entre duas âncoras: se o reconhecimento tem o mesmo número de
  // palavras no meio, usamos uma a uma (palavra mal reconhecida, ex.: "raio" no lugar de "raiz");
  // senão espalhamos o intervalo entre as âncoras.
  const anchors = [[-1, -1], ...pairs, [flat.length, tokens.length]];
  for (let k = 0; k < anchors.length - 1; k++) {
    const [i0, j0] = anchors[k];
    const [i1, j1] = anchors[k + 1];
    const gapA = i1 - i0 - 1;
    const gapB = j1 - j0 - 1;
    if (gapA <= 0) continue;
    if (gapA === gapB) {
      for (let x = 0; x < gapA; x++) times[i0 + 1 + x] = { s: tokens[j0 + 1 + x].s, e: tokens[j0 + 1 + x].e };
      continue;
    }
    let from;
    let to;
    if (gapB > 0) {
      from = tokens[j0 + 1].s;
      to = tokens[j1 - 1].e;
    } else {
      const prevEnd = i0 >= 0 && times[i0] ? times[i0].e : null;
      const nextStart = i1 < flat.length && times[i1] ? times[i1].s : null;
      // Palavras perdidas que abrem uma linha nova ficam coladas no começo dessa linha (antes da
      // próxima âncora), não no fim da linha anterior — entre as duas costuma haver uma pausa.
      const abreLinha = i0 < 0 || flat[i0 + 1].li !== flat[i0].li;
      if (abreLinha && nextStart !== null && (i1 >= flat.length || flat[i1].li === flat[i0 + 1].li)) {
        to = nextStart;
        from = Math.max(prevEnd ?? 0, to - 0.45 * gapA);
      } else {
        from = prevEnd ?? Math.max(0, (nextStart ?? 0) - 0.4 * gapA);
        to = nextStart ?? from + 0.4 * gapA;
        // não esticar uma palavra perdida por um intervalo instrumental inteiro
        to = Math.min(to, from + 0.45 * gapA);
      }
    }
    const step = Math.max(0.05, (to - from) / gapA);
    for (let x = 0; x < gapA; x++) times[i0 + 1 + x] = { s: from + step * x, e: from + step * (x + 1) };
  }

  const out = lines.map((line) => ({ text: line.text, words: [] }));
  flat.forEach((x, k) => {
    out[x.li].words.push({ w: x.w, s: round2(times[k].s), e: round2(times[k].e) });
  });

  // O reconhecimento às vezes "cola" a pausa antes da linha na primeira palavra (ex.: "Um" de
  // 8,7 s a 10,0 s quando foi cantado perto de 9,5 s). Nota longa no canto fica no fim da linha,
  // não no começo: quando a primeira palavra da linha começa grudada no fim da linha anterior e
  // dura mais de 0,9 s, ela passa a começar 0,6 s antes de terminar. Palavra longa que começa
  // depois de uma pausa (ex.: "Parabéns" cantado devagar) fica como está.
  for (let k = 1; k < out.length; k++) {
    const w0 = out[k].words[0];
    const prev = out[k - 1].words[out[k - 1].words.length - 1];
    if (w0 && prev && w0.s - prev.e < 0.15 && w0.e - w0.s > 0.9) w0.s = round2(w0.e - 0.6);
  }

  // Tempos sempre crescentes, sem sobreposição, buracos pequenos preenchidos (o destaque
  // não "pisca" entre palavras) e duração mínima por palavra.
  let last = 0;
  const all = out.flatMap((l) => l.words);
  all.forEach((w, k) => {
    w.s = Math.max(w.s, last);
    const next = all[k + 1];
    if (next && next.s - w.e < 0.25 && next.s >= w.s) w.e = next.s;
    w.e = round2(Math.max(w.e, w.s + 0.08));
    last = w.s;
  });
  return splitLongLines(out.filter((l) => l.words.length));
}

// Cabem 3 fileiras no karaokê; mais que isso a letra subia por cima da capa (25/12/2026: cliente
// que escreveu um parágrafo inteiro numa linha só).
export const MAX_LINE_CHARS = 60;
const IDEAL_LINE_CHARS = 42;
const ABBREVIATION = /^(sr|sra|srta|dr|dra|d|st|sto|sta|prof|profa|pe)\.$/i;
const GLUED = /^(a|o|e|as|os|um|uma|de|da|do|das|dos|em|na|no|nas|nos|que|com|por|pra|para|se|ao|à|meu|minha|seu|sua|dona|seu|sr\.?|sra\.?)$/i;

/** Quanto custa cortar depois desta palavra: fim de frase e pausa na voz são de graça. */
function breakCost(word, next) {
  if (GLUED.test(word.w) || ABBREVIATION.test(word.w)) return 1.5;
  if (/[.!?…]["”')]*$/.test(word.w)) return 0;
  if (next.s - word.e > 0.5) return 0.1;
  if (/[,;:]$/.test(word.w)) return 0.2;
  return 0.8;
}

/** Divide linhas compridas em pedaços que cabem na tela, mantendo o tempo de cada palavra. */
export function splitLongLines(lines, max = MAX_LINE_CHARS) {
  return lines.flatMap((line) => {
    if (line.text.length <= max) return [line];
    const { words } = line;
    const n = words.length;
    const best = Array(n + 1).fill(Infinity);
    const from = Array(n + 1).fill(0);
    best[0] = 0;
    for (let end = 1; end <= n; end++) {
      let len = -1;
      for (let start = end - 1; start >= 0; start--) {
        len += words[start].w.length + 1;
        if (len > max && start < end - 1) break;
        const cost = best[start] + ((len - IDEAL_LINE_CHARS) / IDEAL_LINE_CHARS) ** 2 * 2
          + (end < n ? breakCost(words[end - 1], words[end]) : 0);
        if (cost < best[end]) { best[end] = cost; from[end] = start; }
      }
    }
    const parts = [];
    for (let end = n; end > 0; end = from[end]) {
      const piece = words.slice(from[end], end);
      parts.unshift({ text: piece.map((w) => w.w).join(' '), words: piece });
    }
    return parts;
  });
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Tempos pelo Whisper local (faster-whisper na VPS). Retorna tokens {w,s,e} ou lança erro.
 * A letra oficial vai como prompt para o modelo reconhecer melhor nomes e palavras raras.
 */
export async function fetchLocalWhisperTimedTokens({ audioFilePath, lyrics = '', config = process.env, runImpl = run }) {
  if (!audioFilePath) throw new Error('áudio ausente para o Whisper');
  const args = [config.WHISPER_SCRIPT || WHISPER_SCRIPT, audioFilePath, '--language', config.WHISPER_LANGUAGE || 'pt'];
  if (config.WHISPER_MODEL) args.push('--model', config.WHISPER_MODEL);
  if (config.WHISPER_THREADS) args.push('--threads', String(config.WHISPER_THREADS));
  let promptFile = null;
  const prompt = parseLyricsLines(lyrics).map((l) => l.text).join(' ').slice(0, 800);
  if (prompt) {
    promptFile = path.join(path.dirname(audioFilePath), `whisper_prompt_${Date.now()}.txt`);
    await fs.writeFile(promptFile, prompt, 'utf8');
    args.push('--prompt-file', promptFile);
  }
  try {
    const out = await runImpl(config.WHISPER_PYTHON || 'python3', args, { timeoutMs: 20 * 60 * 1000 });
    let data;
    try { data = JSON.parse(String(out).trim().split('\n').pop()); } catch { throw new Error('Whisper devolveu uma resposta que não é JSON'); }
    const tokens = toTimedTokens(data?.words || []);
    if (!tokens.length) throw new Error('Whisper não reconheceu nenhuma palavra');
    return tokens;
  } finally {
    if (promptFile) await fs.rm(promptFile, { force: true }).catch(() => {});
  }
}

/**
 * Ponto único usado pelos jobs: devolve as linhas da letra com o tempo de cada palavra.
 * `vocalsFilePath` (faixa só de voz do Demucs) é preferida quando existe; se o Whisper falhar
 * nela, tenta de novo na música inteira. Nunca lança — sem como sincronizar, devolve [].
 */
export async function getSyncedLyrics({ lyrics, audioFilePath, vocalsFilePath, config = process.env, runImpl = run }) {
  if (!parseLyricsLines(lyrics).length) return { lines: [], source: 'sem_letra' };
  const tries = [];
  if (vocalsFilePath) tries.push(['whisper_voz', vocalsFilePath]);
  if (audioFilePath) tries.push(['whisper', audioFilePath]);
  for (const [source, file] of tries) {
    try {
      const tokens = await fetchLocalWhisperTimedTokens({ audioFilePath: file, lyrics, config, runImpl });
      const lines = alignLyricsToTokens(lyrics, tokens);
      if (lines.length) return { lines, source };
    } catch (err) {
      console.warn(`[LyricsTiming] Fonte ${source} falhou: ${err?.message}`);
    }
  }
  return { lines: [], source: 'indisponivel' };
}
