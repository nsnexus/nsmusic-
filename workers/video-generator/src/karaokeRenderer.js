// Renderização do karaokê vertical (estilo player) e separação de voz (playback) com Demucs.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { KARAOKE_LAYOUT, buildKaraokeStaticAss, buildKaraokeAss, pickAccent } from './assLyrics.js';
import { getAudioDuration } from './ffmpegRunner.js';

/** Executa um comando e devolve stdout; rejeita com o fim do stderr se falhar. */
export function run(cmd, args, { onStderr, timeoutMs = 30 * 60 * 1000, stdoutBinary = false } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args);
    const out = [];
    let err = '';
    const timer = setTimeout(() => { proc.kill('SIGKILL'); }, timeoutMs);
    proc.stdout.on('data', (d) => out.push(d));
    proc.stderr.on('data', (d) => {
      const t = d.toString();
      err = (err + t).slice(-8000);
      if (onStderr) onStderr(t);
    });
    proc.on('error', (e) => { clearTimeout(timer); reject(new Error(`Falha ao iniciar ${cmd}: ${e.message}`)); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(stdoutBinary ? Buffer.concat(out) : Buffer.concat(out).toString());
      const e = new Error(`${cmd} saiu com código ${code}: ${err.slice(-600)}`);
      e.details = err;
      reject(e);
    });
  });
}

/** Caminho seguro dentro do filtro subtitles= do FFmpeg. */
export function escapeFilterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function progressParser(duration, onProgress) {
  return (text) => {
    const m = text.match(/time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
    if (m && onProgress && duration > 0) {
      const secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
      onProgress(Math.min(99, Math.round((secs / duration) * 100)));
    }
  };
}

/** Cor média da capa (para escolher dourado ou azul). */
export async function getAverageColor(imagePath) {
  try {
    const buf = await run('ffmpeg', ['-v', 'error', '-i', imagePath, '-vf', 'scale=1:1:flags=area', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { stdoutBinary: true });
    if (buf.length >= 3) return { r: buf[0], g: buf[1], b: buf[2] };
  } catch (err) {
    console.warn('[Karaoke] Não consegui ler a cor da capa:', err?.message);
  }
  return null;
}

/**
 * Imagem de fundo fixa: capa desfocada e escurecida, card do player, título e a capa com
 * cantos arredondados. Feita uma vez; o vídeo só anima a barra e a letra por cima.
 */
export async function buildKaraokeBackground({ coverPath, title, duration, workDir }) {
  const L = KARAOKE_LAYOUT;
  const staticAss = path.join(workDir, 'karaoke_static.ass');
  await fs.writeFile(staticAss, buildKaraokeStaticAss({ title, duration }), 'utf8');
  const out = path.join(workDir, 'karaoke_bg.png');
  const S = L.art.size;
  const R = L.art.r;
  const half = S / 2;
  const inner = half - R;
  // máscara de cantos arredondados (só 1 quadro, então o geq não pesa)
  const alpha = `if(gt(abs(X-${half})\\,${inner})*gt(abs(Y-${half})\\,${inner})\\,if(lte(hypot(abs(X-${half})-${inner}\\,abs(Y-${half})-${inner})\\,${R})\\,255\\,0)\\,255)`;
  const filter = [
    `[0:v]split=2[a][b]`,
    `[a]scale=${L.W}:${L.H}:force_original_aspect_ratio=increase,crop=${L.W}:${L.H},scale=${L.W / 4}:${L.H / 4},boxblur=12:2,scale=${L.W}:${L.H},format=rgb24,geq=r='r(X\\,Y)*0.40*(1-0.35*Y/H)':g='g(X\\,Y)*0.40*(1-0.35*Y/H)':b='b(X\\,Y)*0.40*(1-0.35*Y/H)',subtitles='${escapeFilterPath(staticAss)}'[bg]`,
    `[b]crop='min(iw\\,ih)':'min(iw\\,ih)',scale=${S}:${S}:flags=lanczos,format=rgba,geq=r='r(X\\,Y)':g='g(X\\,Y)':b='b(X\\,Y)':a='${alpha}'[art]`,
    `[bg][art]overlay=${L.art.x}:${L.art.y}:format=auto,format=rgb24[v]`,
  ].join(';');
  await run('ffmpeg', ['-y', '-v', 'error', '-i', coverPath, '-filter_complex', filter, '-map', '[v]', '-frames:v', '1', '-update', '1', out]);
  return out;
}

/**
 * Vídeo karaokê 1080x1920. `audioPath` é o áudio que vai no vídeo (playback, se houver).
 * Retorna { videoPath, duration, accent }.
 */
export async function renderKaraokeVideo({ coverPath, audioPath, lines, title, endText, workDir, outputPath, onProgress }) {
  const duration = await getAudioDuration(audioPath);
  const accent = pickAccent(await getAverageColor(coverPath));
  const bg = await buildKaraokeBackground({ coverPath, title, duration, workDir });
  const assPath = path.join(workDir, 'karaoke.ass');
  await fs.writeFile(assPath, buildKaraokeAss({ lines, duration, accent, title, endText }), 'utf8');
  const fadeOut = Math.max(0, duration - 1.5).toFixed(2);
  const vf = `subtitles='${escapeFilterPath(assPath)}',fade=t=in:st=0:d=1,fade=t=out:st=${fadeOut}:d=1.5,format=yuv420p`;
  await run('ffmpeg', [
    '-y', '-loop', '1', '-framerate', '30', '-i', bg, '-i', audioPath,
    '-vf', vf, '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '21', '-r', '30', '-g', '60', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '44100',
    '-t', duration.toFixed(2), '-movflags', '+faststart', outputPath,
  ], { onStderr: progressParser(duration, onProgress) });
  return { videoPath: outputPath, duration, accent };
}

/** Mesmo vídeo com outra trilha (ex.: versão "com voz"), sem recodificar a imagem. */
export async function swapAudio({ videoPath, audioPath, outputPath }) {
  await run('ffmpeg', ['-y', '-v', 'error', '-i', videoPath, '-i', audioPath, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', outputPath]);
  return outputPath;
}

/**
 * Separa a voz com Demucs (htdemucs, CPU). Retorna { instrumentalMp3, vocalsWav }.
 * Precisa de python3 + demucs instalados (ver Dockerfile).
 */
export async function separateVocals({ audioPath, workDir, config = process.env }) {
  const wav = path.join(workDir, 'mix.wav');
  await run('ffmpeg', ['-y', '-v', 'error', '-i', audioPath, '-vn', '-ar', '44100', '-ac', '2', wav]);
  const outDir = path.join(workDir, 'sep');
  const jobs = String(config.DEMUCS_JOBS || '1');
  await run(config.DEMUCS_PYTHON || 'python3', ['-m', 'demucs', '--two-stems=vocals', '-n', config.DEMUCS_MODEL || 'htdemucs', '-d', 'cpu', '-j', jobs, '-o', outDir, wav], { timeoutMs: 20 * 60 * 1000 });
  const stemDir = path.join(outDir, config.DEMUCS_MODEL || 'htdemucs', 'mix');
  const instrumentalMp3 = path.join(workDir, 'playback.mp3');
  await run('ffmpeg', ['-y', '-v', 'error', '-i', path.join(stemDir, 'no_vocals.wav'), '-c:a', 'libmp3lame', '-b:a', '320k', instrumentalMp3]);
  return { instrumentalMp3, vocalsWav: path.join(stemDir, 'vocals.wav') };
}
