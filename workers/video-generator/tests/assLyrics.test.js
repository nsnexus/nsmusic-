import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { karaokeText, buildSchedule, buildKaraokeAss, buildSlideshowLyricsAss, pickAccent, formatAssTime, escapeAssText } from '../src/assLyrics.js';

const lines = [
  { text: 'Oi mãe', words: [{ w: 'Oi', s: 5, e: 5.5 }, { w: 'mãe', s: 5.5, e: 6.2 }] },
  { text: 'Te amo', words: [{ w: 'Te', s: 6.4, e: 6.8 }, { w: 'amo', s: 6.8, e: 8 }] },
  { text: 'Depois da pausa', words: [{ w: 'Depois', s: 20, e: 20.5 }, { w: 'da', s: 20.5, e: 20.7 }, { w: 'pausa', s: 20.7, e: 21.5 }] },
];

describe('assLyrics', () => {
  test('karaokeText conta o atraso inicial e usa \\kf por palavra', () => {
    assert.equal(karaokeText(lines[0], 4.65), '{\\k35}{\\kf50}Oi {\\kf70}mãe');
  });

  test('buildSchedule marca a pausa instrumental antes da linha 3', () => {
    const { items, gaps } = buildSchedule(lines);
    assert.equal(items.length, 3);
    assert.ok(gaps.some((g) => g.nextIndex === 2), 'pausa antes de "Depois da pausa"');
    assert.ok(gaps.some((g) => g.nextIndex === 0), 'intro antes da primeira linha');
  });

  test('buildKaraokeAss tem barra, tempo e todas as linhas', () => {
    const ass = buildKaraokeAss({ lines, duration: 30, title: 'Canção para Ana' });
    assert.match(ass, /PlayResX: 1080/);
    assert.match(ass, /\\t\(0,30000,\\clip/);
    for (const l of lines) for (const w of l.words) assert.ok(ass.includes(w.w));
    assert.match(ass, /Canção para Ana/);
  });

  test('legenda do slideshow é 720x1280', () => {
    assert.match(buildSlideshowLyricsAss({ lines }), /PlayResY: 1280/);
  });

  test('cor de destaque e utilitários', () => {
    assert.deepEqual(pickAccent({ r: 200, g: 150, b: 60 }), { r: 255, g: 204, b: 92 });
    assert.deepEqual(pickAccent({ r: 60, g: 120, b: 200 }), { r: 140, g: 219, b: 255 });
    assert.equal(formatAssTime(61.5), '0:01:01.50');
    assert.equal(escapeAssText('a{b}\\c'), 'a(b)/c');
  });
});
