// Geração das legendas .ass (libass, queimadas pelo FFmpeg) com a letra acendendo palavra por
// palavra (\kf). Dois layouts:
//   - 'karaoke'  : 1080x1920, card de player no alto (capa, título, barra de tempo) e a letra
//                  embaixo — o mesmo visual dos karaokês que eram feitos à mão.
//   - 'slideshow': 720x1280, letra na parte de baixo, por cima das fotos do vídeo de homenagem.
//
// Recebe as linhas já sincronizadas por lyricsTiming.js: [{ text, words: [{ w, s, e }] }].

export const KARAOKE_LAYOUT = {
  W: 1080,
  H: 1920,
  card: { x: 110, y: 150, w: 860, h: 1080, r: 40 },
  art: { x: 150, y: 190, size: 780, r: 28 },
  titleY: 1042,
  subtitleY: 1090,
  bar: { x: 150, y: 1130, w: 780, h: 8 },
  timesY: 1182,
  lyricsY: 1520, // base da linha atual (cresce para cima) / topo da próxima linha
};

const ACCENTS = {
  azul: { r: 140, g: 219, b: 255 },
  dourado: { r: 255, g: 204, b: 92 },
};

/** Cor ASS (&HAABBGGRR) a partir de RGB e alpha (0 = opaco, 255 = invisível). */
export function assColor({ r, g, b }, alpha = 0) {
  const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).toUpperCase().padStart(2, '0');
  return `&H${h(alpha)}${h(b)}${h(g)}${h(r)}`;
}

/** Cor para override inline (\\1c): &HBBGGRR& — sem alpha. */
export function assInlineColor({ r, g, b }) {
  const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).toUpperCase().padStart(2, '0');
  return `&H${h(b)}${h(g)}${h(r)}&`;
}

/** Escolhe a cor de destaque pela capa: capa quente → dourado, fria → azul-claro. */
export function pickAccent(avgRgb) {
  if (avgRgb && avgRgb.r > avgRgb.b + 12) return ACCENTS.dourado;
  return ACCENTS.azul;
}

export function formatAssTime(seconds) {
  const t = Math.max(0, seconds);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.floor(Math.round((t % 1) * 100) % 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function mmss(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Texto seguro para ASS (chaves e barra invertida têm significado especial). */
export function escapeAssText(text) {
  return String(text || '').replace(/\\/g, '/').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\r?\n/g, ' ');
}

/** Caminho de desenho ASS de um retângulo com cantos arredondados. */
export function roundRectPath(x, y, w, h, r) {
  const k = 0.5523 * r;
  const f = (n) => Math.round(n);
  return [
    `m ${f(x + r)} ${f(y)}`,
    `l ${f(x + w - r)} ${f(y)}`,
    `b ${f(x + w - r + k)} ${f(y)} ${f(x + w)} ${f(y + r - k)} ${f(x + w)} ${f(y + r)}`,
    `l ${f(x + w)} ${f(y + h - r)}`,
    `b ${f(x + w)} ${f(y + h - r + k)} ${f(x + w - r + k)} ${f(y + h)} ${f(x + w - r)} ${f(y + h)}`,
    `l ${f(x + r)} ${f(y + h)}`,
    `b ${f(x + r - k)} ${f(y + h)} ${f(x)} ${f(y + h - r + k)} ${f(x)} ${f(y + h - r)}`,
    `l ${f(x)} ${f(y + r)}`,
    `b ${f(x)} ${f(y + r - k)} ${f(x + r - k)} ${f(y)} ${f(x + r)} ${f(y)}`,
  ].join(' ');
}

function circlePath(cx, cy, r) {
  return roundRectPath(cx - r, cy - r, 2 * r, 2 * r, r);
}

function header({ W, H, styles }) {
  return `[Script Info]
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
PlayResX: ${W}
PlayResY: ${H}
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styles.join('\n')}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
}

function dialogue(layer, start, end, style, text) {
  return `Dialogue: ${layer},${formatAssTime(start)},${formatAssTime(end)},${style},,0,0,0,,${text}`;
}

/** Texto da linha com \kf por palavra, contando a partir do início do evento. */
export function karaokeText(line, eventStart) {
  let cursor = eventStart;
  let out = '';
  for (const w of line.words) {
    const gap = Math.round((w.s - cursor) * 100);
    if (gap > 0) out += `{\\k${gap}}`;
    const dur = Math.max(1, Math.round((w.e - Math.max(w.s, cursor)) * 100));
    out += `{\\kf${dur}}${escapeAssText(w.w)} `;
    cursor = Math.max(cursor, w.e);
  }
  return out.trim();
}

/**
 * Agenda de exibição: para cada linha, quando ela aparece como "atual" e quando há uma pausa
 * instrumental antes dela (aí mostramos ♪ ♪ ♪, a contagem e a próxima linha apagada).
 */
export function buildSchedule(lines, { lead = 0.35, gapThreshold = 3.5, hold = 1.0 } = {}) {
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i].words[0].s;
    const end = lines[i].words[lines[i].words.length - 1].e;
    const nextStart = i + 1 < lines.length ? lines[i + 1].words[0].s : null;
    const prev = items[i - 1];
    const seguida = prev && start - prev.end <= gapThreshold;
    const showFrom = seguida ? prev.showTo : Math.max(0, start - lead);
    let showTo;
    if (nextStart === null) showTo = end + hold;
    else if (nextStart - end > gapThreshold) showTo = end + hold;
    // Não troca antes de a última palavra terminar de ser cantada.
    else showTo = Math.max(showFrom + 0.3, nextStart - lead, Math.min(end, nextStart));
    items.push({ i, showFrom, showTo, start, end });
  }
  const gaps = [];
  let prevEnd = 0;
  items.forEach((it, idx) => {
    const gapFrom = idx === 0 ? 0 : items[idx - 1].showTo;
    if (it.showFrom - gapFrom > 1.0 && (idx === 0 || it.start - prevEnd > gapThreshold)) {
      gaps.push({ from: gapFrom, to: it.showFrom, nextIndex: it.i });
    }
    prevEnd = it.end;
  });
  return { items, gaps };
}

function lyricEvents(lines, { styleCur, styleNext, styleNotes, styleDots, x, y, gapNotes = true, dotSpacing, dotsY }) {
  const { items, gaps } = buildSchedule(lines);
  const ev = [];
  for (const it of items) {
    const line = lines[it.i];
    ev.push(dialogue(2, it.showFrom, it.showTo, styleCur, `{\\an2\\pos(${x},${y})\\fad(150,120)}${karaokeText(line, it.showFrom)}`));
    const next = lines[it.i + 1];
    const nextIsContinuous = next && items[it.i + 1] && Math.abs(items[it.i + 1].showFrom - it.showTo) < 0.05;
    if (nextIsContinuous) {
      ev.push(dialogue(1, it.showFrom, it.showTo, styleNext, `{\\an8\\pos(${x},${y + 40})\\fad(150,0)}${escapeAssText(next.text)}`));
    }
  }
  for (const g of gaps) {
    if (gapNotes) ev.push(dialogue(1, g.from, g.to, styleNotes, `{\\an2\\pos(${x},${y - 60})\\fad(300,200)}♪   ♪   ♪`));
    ev.push(dialogue(1, g.from, g.to, styleNext, `{\\an8\\pos(${x},${y + 40})\\fad(300,0)}${escapeAssText(lines[g.nextIndex].text)}`));
    // contagem: 3 pontos que se apagam um por segundo antes da voz voltar
    if (g.to - g.from >= 3.2) {
      for (let d = 0; d < 3; d++) {
        const cx = x + (d - 1) * dotSpacing;
        const offAt = g.to - (2 - d);
        ev.push(dialogue(1, g.to - 3.2, offAt, styleDots, `{\\an7\\pos(0,0)\\p1}${circlePath(cx, dotsY, 11)}{\\p0}`));
      }
    }
  }
  return ev;
}

/**
 * Camada fixa do karaokê (desenhada uma vez numa imagem): sombra e card, título, nome do
 * estúdio, trilho da barra e duração total. A capa é sobreposta depois pelo FFmpeg.
 */
export function buildKaraokeStaticAss({ title, subtitle = 'NS Music', duration }) {
  const L = KARAOKE_LAYOUT;
  const c = L.card;
  const styles = [
    'Style: Shape,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
    'Style: Title,Montserrat,46,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,1,0,0,0,1',
    'Style: Sub,Montserrat,30,&H4DFFFFFF,&H4DFFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,1,0,0,0,1',
    'Style: Time,Montserrat,26,&H4DFFFFFF,&H4DFFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,3,0,0,0,1',
  ];
  const ev = [
    dialogue(0, 0, 10, 'Shape', `{\\an7\\pos(0,18)\\blur22\\1c&H000000&\\1a&H70&\\p1}${roundRectPath(c.x - 10, c.y - 6, c.w + 20, c.h + 20, c.r + 8)}{\\p0}`),
    dialogue(1, 0, 10, 'Shape', `{\\an7\\pos(0,0)\\1c&HFFFFFF&\\1a&HE6&\\bord2\\3c&HFFFFFF&\\3a&HD2&\\p1}${roundRectPath(c.x, c.y, c.w, c.h, c.r)}{\\p0}`),
    dialogue(2, 0, 10, 'Title', `{\\pos(${L.art.x},${L.titleY})}${escapeAssText(title)}`),
    dialogue(2, 0, 10, 'Sub', `{\\pos(${L.art.x},${L.subtitleY})}${escapeAssText(subtitle)}`),
    dialogue(2, 0, 10, 'Shape', `{\\an7\\pos(0,0)\\1c&HFFFFFF&\\1a&HC0&\\p1}${roundRectPath(L.bar.x, L.bar.y, L.bar.w, L.bar.h, 4)}{\\p0}`),
    dialogue(2, 0, 10, 'Time', `{\\pos(${L.bar.x + L.bar.w},${L.timesY})}${mmss(duration)}`),
  ];
  return header({ W: L.W, H: L.H, styles }) + ev.join('\n') + '\n';
}

/** Camada animada do karaokê: barra de progresso, tempo corrido, letra e encerramento. */
export function buildKaraokeAss({ lines, duration, accent = ACCENTS.azul, title, endText }) {
  const L = KARAOKE_LAYOUT;
  const acc = assColor(accent);
  const white = assColor({ r: 255, g: 255, b: 255 }, 0x14);
  const styles = [
    'Style: Shape,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
    'Style: Time,Montserrat,26,&H4DFFFFFF,&H4DFFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,1,0,0,0,1',
    `Style: Cur,Montserrat,64,${acc},${white},&H00000000,&H96000000,-1,0,0,0,100,100,0,0,1,0,3,2,50,50,0,1`,
    'Style: Next,Montserrat,50,&H8CFFFFFF,&H8CFFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,8,60,60,0,1',
    `Style: Notes,DejaVu Sans,64,${acc},${acc},&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,2,0,0,0,1`,
    'Style: Dots,Arial,20,&H1AFFFFFF,&H1AFFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
    'Style: End,Montserrat,56,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,60,60,0,1',
    `Style: Heart,DejaVu Sans,80,${acc},${acc},&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1`,
  ];
  const accInline = assInlineColor(accent);
  const ms = Math.round(duration * 1000);
  const b = L.bar;
  const ev = [
    dialogue(3, 0, duration, 'Shape', `{\\an7\\pos(0,0)\\1c${accInline}\\clip(${b.x},${b.y - 2},${b.x},${b.y + b.h + 2})\\t(0,${ms},\\clip(${b.x},${b.y - 2},${b.x + b.w},${b.y + b.h + 2}))\\p1}${roundRectPath(b.x, b.y, b.w, b.h, 4)}{\\p0}`),
    dialogue(4, 0, duration, 'Shape', `{\\an7\\move(0,0,${b.w},0,0,${ms})\\1c&HFFFFFF&\\p1}${circlePath(b.x, b.y + b.h / 2, 13)}{\\p0}`),
  ];
  for (let s = 0; s < Math.ceil(duration); s++) {
    ev.push(dialogue(3, s, Math.min(duration, s + 1), 'Time', `{\\pos(${b.x},${L.timesY})}${mmss(s)}`));
  }
  if (lines.length) {
    ev.push(...lyricEvents(lines, {
      styleCur: 'Cur', styleNext: 'Next', styleNotes: 'Notes', styleDots: 'Dots',
      x: L.W / 2, y: L.lyricsY, dotSpacing: 60, dotsY: L.lyricsY - 10,
    }));
    const lastEnd = lines[lines.length - 1].words.slice(-1)[0].e + 1.2;
    if (duration - lastEnd > 2) {
      ev.push(dialogue(2, lastEnd, duration, 'End', `{\\pos(${L.W / 2},${L.lyricsY - 60})\\fad(1200,0)}${escapeAssText(endText || title || '')}`));
      ev.push(dialogue(2, lastEnd, duration, 'Heart', `{\\pos(${L.W / 2},${L.lyricsY + 50})\\fad(1500,0)}♥`));
    }
  } else {
    ev.push(dialogue(2, 0, duration, 'End', `{\\pos(${L.W / 2},${L.lyricsY - 60})\\fad(800,0)}${escapeAssText(title || '')}`));
  }
  return header({ W: L.W, H: L.H, styles }) + ev.join('\n') + '\n';
}

/** Legenda da letra por cima do vídeo de fotos (720x1280). */
export function buildSlideshowLyricsAss({ lines, width = 720, height = 1280, accent = ACCENTS.dourado }) {
  const acc = assColor(accent);
  const styles = [
    `Style: Cur,Montserrat,48,${acc},&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,2,2,36,36,0,1`,
    'Style: Next,Montserrat,34,&H40FFFFFF,&H40FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,8,40,40,0,1',
    `Style: Notes,DejaVu Sans,44,${acc},${acc},&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,2,0,0,0,1`,
    'Style: Dots,Arial,20,&H1AFFFFFF,&H1AFFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,7,0,0,0,1',
  ];
  const y = Math.round(height * 0.86);
  const ev = lyricEvents(lines, {
    styleCur: 'Cur', styleNext: 'Next', styleNotes: 'Notes', styleDots: 'Dots',
    x: width / 2, y, gapNotes: false, dotSpacing: 40, dotsY: y - 20,
  });
  return header({ W: width, H: height, styles }) + ev.join('\n') + '\n';
}
