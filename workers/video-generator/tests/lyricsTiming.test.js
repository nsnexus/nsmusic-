import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLyricsLines, toTimedTokens, alignLyricsToTokens, extractAlignedWords, fetchKieTimedTokens, getSyncedLyrics,
} from '../src/lyricsTiming.js';

const LETRA = `[Refrão]
Mãe, sua presença é presente
Feito raiz, feito abrigo

[Ponte]
Ana Maria, eu te amo`;

describe('lyricsTiming', () => {
  test('parseLyricsLines ignora marcações de seção e linhas vazias', () => {
    const lines = parseLyricsLines(LETRA);
    assert.deepEqual(lines.map((l) => l.text), ['Mãe, sua presença é presente', 'Feito raiz, feito abrigo', 'Ana Maria, eu te amo']);
  });

  test('toTimedTokens tira [Verse] e divide item com várias palavras', () => {
    const t = toTimedTokens([{ word: '[Verse]\nOi gente', startS: 1, endS: 2, success: true }], { startKey: 'startS', endKey: 'endS' });
    assert.equal(t.length, 2);
    assert.equal(t[0].w, 'Oi');
    assert.equal(t[1].s, 1.5);
  });

  test('alinhamento usa a grafia da letra oficial e interpola palavra perdida', () => {
    const tokens = [
      ['mae', 1, 1.5], ['sua', 1.6, 1.9], ['presenca', 2, 2.6], ['e', 2.7, 2.8], ['presente', 2.9, 3.6],
      ['feito', 4, 4.3], ['raio', 4.3, 4.8], ['feito', 5, 5.3], ['abrigo', 5.3, 6],
      // "Ana" não reconhecido
      ['maria', 8.4, 8.9], ['eu', 9, 9.2], ['te', 9.2, 9.4], ['amo', 9.4, 10],
    ].map(([w, s, e]) => ({ w, s, e }));
    const lines = alignLyricsToTokens(LETRA, tokens);
    assert.equal(lines.length, 3);
    assert.equal(lines[0].words[0].w, 'Mãe,');
    assert.equal(lines[1].words[1].w, 'raiz,');
    assert.equal(lines[1].words[1].s, 4.3);
    const ana = lines[2].words[0];
    assert.ok(ana.s >= 6 && ana.e <= 8.4, `Ana interpolada entre as âncoras: ${JSON.stringify(ana)}`);
    const all = lines.flatMap((l) => l.words);
    for (let i = 1; i < all.length; i++) assert.ok(all[i].s >= all[i - 1].s, 'tempos crescentes');
  });

  test('extractAlignedWords acha a lista em resposta aninhada ou resultJson em texto', () => {
    const sync = { code: 200, data: { code: 200, data: { alignedWords: [{ word: 'a', startS: 0, endS: 1 }] } } };
    assert.equal(extractAlignedWords(sync).length, 1);
    const asJob = { data: { state: 'success', resultJson: JSON.stringify({ alignedWords: [{ word: 'b' }] }) } };
    assert.equal(extractAlignedWords(asJob)[0].word, 'b');
  });

  test('fetchKieTimedTokens manda task_id/audio_id e lê a resposta síncrona', async () => {
    let sent;
    const fetchImpl = async (url, opts) => {
      sent = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ code: 200, data: { code: 200, data: { alignedWords: [{ word: 'Oi', startS: 1, endS: 1.4, success: true }] } } }) };
    };
    const tokens = await fetchKieTimedTokens({ taskId: 't1', audioId: 'a1', apiKey: 'k', fetchImpl });
    assert.equal(sent.model, 'ai-music-api/timeStamped-lyrics');
    assert.deepEqual(sent.input, { task_id: 't1', audio_id: 'a1' });
    assert.deepEqual(tokens, [{ w: 'Oi', s: 1, e: 1.4 }]);
  });

  test('getSyncedLyrics nunca lança e devolve vazio sem chave configurada', async () => {
    const r = await getSyncedLyrics({ lyrics: LETRA, sunoTaskId: 't', audioId: 'a', config: {} });
    assert.deepEqual(r, { lines: [], source: 'indisponivel' });
  });
});
