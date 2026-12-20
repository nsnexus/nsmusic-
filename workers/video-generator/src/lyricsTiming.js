// Letra sincronizada palavra por palavra.
//
// Fonte dos tempos, em ordem de preferência:
//   1. Kie.ai "timestamped lyrics" (só para músicas geradas pelo Suno via Kie): precisa do
//      taskId e do audioId da faixa. É rápido, barato e vem do próprio Suno.
//   2. OpenAI Whisper (fallback): para músicas de outros provedores ou se o Kie falhar.
//
// Em ambos os casos o TEXTO exibido é sempre a letra oficial do pedido (order.lyrics). Os tempos
// vindos do áudio são só "âncoras": alinhamos as palavras reconhecidas com as palavras da letra
// oficial (LCS) e interpolamos as que o reconhecimento perdeu. Assim nome próprio, acento e
// pontuação saem exatamente como o cliente aprovou.

import fs from 'node:fs/promises';

const KIE_CREATE_TASK = 'https://api.kie.ai/api/v1/jobs/createTask';
const KIE_RECORD_INFO = 'https://api.kie.ai/api/v1/jobs/recordInfo';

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
    .map((l) => l.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((text) => ({ text, words: text.split(' ').filter(Boolean) }));
}

/**
 * Converte a lista de palavras com tempo (Kie ou Whisper) em tokens simples {w, s, e}.
 * O Kie às vezes manda "[Verse]\nPalavra" ou várias palavras num item: tiramos as marcações e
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
      from = i0 >= 0 && times[i0] ? times[i0].e : Math.max(0, (times[i1]?.s ?? 0) - 0.4 * gapA);
      to = i1 < flat.length && times[i1] ? times[i1].s : from + 0.4 * gapA;
      // não esticar uma palavra perdida por um intervalo instrumental inteiro
      to = Math.min(to, from + 0.45 * gapA);
    }
    const step = Math.max(0.05, (to - from) / gapA);
    for (let x = 0; x < gapA; x++) times[i0 + 1 + x] = { s: from + step * x, e: from + step * (x + 1) };
  }

  const out = lines.map((line) => ({ text: line.text, words: [] }));
  flat.forEach((x, k) => {
    out[x.li].words.push({ w: x.w, s: round2(times[k].s), e: round2(times[k].e) });
  });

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
  return out.filter((l) => l.words.length);
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/** Busca os tempos da letra no Kie.ai (Suno). Retorna tokens {w,s,e} ou lança erro. */
export async function fetchKieTimedTokens({ taskId, audioId, apiKey, fetchImpl = fetch, pollMs = 3000, maxWaitMs = 90000 }) {
  if (!apiKey) throw new Error('KIE_API_KEY não configurada na VPS');
  if (!taskId || !audioId) throw new Error('taskId/audioId do Suno ausentes');
  const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };

  const res = await fetchImpl(KIE_CREATE_TASK, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: 'ai-music-api/timeStamped-lyrics', input: { task_id: taskId, audio_id: audioId } }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Kie timestamped-lyrics HTTP ${res.status}`);
  const body = await res.json().catch(() => ({}));

  // A resposta pode vir pronta (síncrona) ou como uma tarefa para consultar depois.
  let words = extractAlignedWords(body);
  const jobId = body?.data?.taskId || body?.data?.task_id;
  const started = Date.now();
  while (!words && jobId && Date.now() - started < maxWaitMs) {
    await new Promise((r) => setTimeout(r, pollMs));
    const r2 = await fetchImpl(`${KIE_RECORD_INFO}?taskId=${encodeURIComponent(jobId)}`, {
      headers,
      signal: AbortSignal.timeout(20000),
    });
    if (!r2.ok) continue;
    const info = await r2.json().catch(() => ({}));
    const state = String(info?.data?.state || '').toLowerCase();
    words = extractAlignedWords(info);
    if (!words && (state === 'fail' || state === 'failed')) throw new Error('Kie não conseguiu gerar os tempos da letra');
  }
  if (!words?.length) throw new Error('Kie não devolveu palavras com tempo');

  const tokens = toTimedTokens(words, { wordKey: 'word', startKey: 'startS', endKey: 'endS' });
  if (!tokens.length) {
    // callback/recordInfo em snake_case
    return toTimedTokens(words, { wordKey: 'word', startKey: 'start_s', endKey: 'end_s' });
  }
  return tokens;
}

/** Procura o array alignedWords em qualquer um dos formatos de resposta do Kie. */
export function extractAlignedWords(body) {
  const seen = new Set();
  const stack = [body];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);
    const arr = cur.alignedWords || cur.aligned_words;
    if (Array.isArray(arr) && arr.length) return arr;
    for (const v of Object.values(cur)) {
      if (typeof v === 'string' && /aligned_?words/i.test(v)) {
        try { stack.push(JSON.parse(v)); } catch { /* resultJson que não é JSON */ }
      } else if (v && typeof v === 'object') stack.push(v);
    }
  }
  return null;
}

/** Fallback: tempos pelo Whisper da OpenAI. Retorna tokens {w,s,e}. */
export async function fetchWhisperTimedTokens({ audioFilePath, lyrics = '', apiKey, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('OPENAI_API_KEY não configurada na VPS');
  const audioBuffer = await fs.readFile(audioFilePath);
  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: 'audio/mpeg' }), 'audio.mp3');
  form.append('model', 'whisper-1');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'word');
  form.append('language', 'pt');
  if (lyrics) form.append('prompt', parseLyricsLines(lyrics).map((l) => l.text).join(' ').slice(0, 800));
  const res = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`Whisper HTTP ${res.status}`);
  const data = await res.json();
  return toTimedTokens(data.words || []);
}

/**
 * Ponto único usado pelos jobs: devolve as linhas da letra com o tempo de cada palavra.
 * Nunca lança — se não houver como sincronizar, devolve [] e o vídeo sai sem letra.
 */
export async function getSyncedLyrics({ lyrics, sunoTaskId, audioId, provider, audioFilePath, config = process.env, fetchImpl = fetch }) {
  if (!parseLyricsLines(lyrics).length) return { lines: [], source: 'sem_letra' };
  const tries = [];
  const isKie = !provider || /kie/i.test(String(provider));
  if (isKie && sunoTaskId && audioId && config.KIE_API_KEY) {
    tries.push(['kie', () => fetchKieTimedTokens({ taskId: sunoTaskId, audioId, apiKey: config.KIE_API_KEY, fetchImpl })]);
  }
  if (config.OPENAI_API_KEY && audioFilePath) {
    tries.push(['whisper', () => fetchWhisperTimedTokens({ audioFilePath, lyrics, apiKey: config.OPENAI_API_KEY, fetchImpl })]);
  }
  for (const [source, fn] of tries) {
    try {
      const tokens = await fn();
      const lines = alignLyricsToTokens(lyrics, tokens);
      if (lines.length) return { lines, source };
    } catch (err) {
      console.warn(`[LyricsTiming] Fonte ${source} falhou: ${err?.message}`);
    }
  }
  return { lines: [], source: 'indisponivel' };
}
