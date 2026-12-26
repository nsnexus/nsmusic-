import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {
  parseLyricsLines, toTimedTokens, alignLyricsToTokens, fetchLocalWhisperTimedTokens, getSyncedLyrics, MAX_LINE_CHARS } from '../src/lyricsTiming.js';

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

  const AUDIO = path.join(os.tmpdir(), 'teste_whisper.wav');
  const saida = (words) => JSON.stringify({ words });

  test('fetchLocalWhisperTimedTokens roda o script local com a letra como prompt', async () => {
    let chamada;
    const runImpl = async (cmd, args) => {
      chamada = { cmd, args };
      return saida([{ word: ' Mãe,', start: 1, end: 1.5 }, { word: 'sua', start: 1.6, end: 1.9 }]);
    };
    const tokens = await fetchLocalWhisperTimedTokens({ audioFilePath: AUDIO, lyrics: LETRA, config: { WHISPER_MODEL: 'small' }, runImpl });
    assert.equal(chamada.cmd, 'python3');
    assert.ok(chamada.args[0].endsWith('whisper_words.py'));
    assert.equal(chamada.args[1], AUDIO);
    assert.ok(chamada.args.includes('--prompt-file'));
    assert.deepEqual(chamada.args.slice(chamada.args.indexOf('--model'), chamada.args.indexOf('--model') + 2), ['--model', 'small']);
    assert.deepEqual(tokens.map((t) => t.w), ['Mãe,', 'sua']);
  });

  test('getSyncedLyrics usa a faixa só de voz primeiro e cai na música inteira se falhar', async () => {
    const arquivos = [];
    const runImpl = async (_cmd, args) => {
      arquivos.push(args[1]);
      if (args[1].includes('vocals')) throw new Error('falhou');
      return saida([{ word: 'Ana', start: 8, end: 8.4 }, { word: 'Maria', start: 8.4, end: 8.9 }, { word: 'eu', start: 9, end: 9.2 }]);
    };
    const r = await getSyncedLyrics({ lyrics: LETRA, audioFilePath: AUDIO, vocalsFilePath: path.join(os.tmpdir(), 'vocals.wav'), config: {}, runImpl });
    assert.equal(arquivos.length, 2);
    assert.equal(r.source, 'whisper');
    assert.ok(r.lines.length > 0);
  });

  test('getSyncedLyrics nunca lança e devolve vazio se o Whisper não roda', async () => {
    const runImpl = async () => { throw new Error('python3 ausente'); };
    const r = await getSyncedLyrics({ lyrics: LETRA, audioFilePath: AUDIO, config: {}, runImpl });
    assert.deepEqual(r, { lines: [], source: 'indisponivel' });
  });
});

describe('linha comprida demais', () => {
  const paragrafo = 'Foi na década de 70 que eles nasceram, na pequena cidade de Itabirito, Minas Gerais, uai...Era inverno, vinte e quatro de junho nasceu uma menina, a filha do Sr. Geraldo e da Dona Vera. O nome dela é Rosana! E foi no outono, dia vinte de março que nasceu um menino, filho do Sr. José Egídio e da Dona Júlia. O nome dele é José Júlio!';
  const tokensDe = (t) => t.replace('...', '... ').split(' ').map((w, i) => ({ w, s: 5 + i * 0.4, e: 5.35 + i * 0.4 }));

  test('vira pedaços que cabem na tela, sem perder palavra nem tempo', () => {
    const out = alignLyricsToTokens(paragrafo, tokensDe(paragrafo));
    assert.ok(out.length >= 6);
    for (const l of out) {
      assert.ok(l.text.length <= MAX_LINE_CHARS, l.text);
      assert.equal(l.words.map((w) => w.w).join(' '), l.text);
      assert.doesNotMatch(l.text, /(\bSr\.|\bDona|\bde|\bda|\bdo)$/);
    }
    assert.equal(out.map((l) => l.text).join(' '), paragrafo.replace('uai...Era', 'uai... Era'));
    const palavras = out.flatMap((l) => l.words);
    palavras.slice(1).forEach((w, i) => assert.ok(w.s >= palavras[i].s));
  });

  test('linha normal continua igual', () => {
    const texto = 'Parabéns pra você nesta data querida';
    assert.deepEqual(alignLyricsToTokens(texto, tokensDe(texto)).map((l) => l.text), [texto]);
  });
});
