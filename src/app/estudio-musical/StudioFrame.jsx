'use client';

import { useEffect, useRef, useState } from 'react';
import { playerDocument } from './playerDocument';

const FPS = 24;
const WIDTH = 720;
const HEIGHT = 1280;
const cancelledError = () => new Error('Exportação cancelada.');

async function encodeStudio({ file, draw, onProgress, isCancelled }) {
  if (!file?.size) throw new Error('O arquivo está vazio. Baixe o MP3 novamente.');
  if (!window.VideoEncoder || !window.AudioEncoder) {
    throw new Error('Este navegador não oferece codificação direta de vídeo e áudio. Tente o Chrome atualizado em outro aparelho.');
  }
  const check = () => { if (isCancelled()) throw cancelledError(); };
  onProgress(0, 'Decodificando música…');
  const offline = new OfflineAudioContext(1, 1, 44100);
  const buffer = await offline.decodeAudioData(await file.arrayBuffer());
  check();
  if (!(buffer.duration > 0) || buffer.duration > 900) throw new Error('Escolha uma música com até 15 minutos.');
  const {
    Output, BufferTarget, Mp4OutputFormat, CanvasSource, AudioBufferSource,
    Quality, canEncodeVideo, canEncodeAudio, Input, BlobSource, ALL_FORMATS,
  } = await import('mediabunny');
  const videoQuality = new Quality({ bitrate: 1800000 });
  const audioQuality = new Quality({ bitrate: 128000 });
  const [videoOk, audioOk] = await Promise.all([
    canEncodeVideo('avc', { width: WIDTH, height: HEIGHT, frameRate: FPS, quality: videoQuality }),
    canEncodeAudio('aac', { numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate, quality: audioQuality }),
  ]);
  check();
  if (!videoOk || !audioOk) throw new Error('Este aparelho não oferece H.264 + AAC para exportar MP4 direto. Experimente outro Chrome ou computador. Nenhuma gravação de tela será iniciada.');
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Não foi possível preparar o canvas de exportação.');
  const out = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  let audioTask, audioError;
  try {
    const video = new CanvasSource(canvas, { codec: 'avc', quality: videoQuality, keyFrameInterval: 2 });
    const audio = new AudioBufferSource({ codec: 'aac', quality: audioQuality });
    out.addVideoTrack(video);
    out.addAudioTrack(audio);
    await out.start();
    check();
    audioTask = audio.add(buffer).then(() => audio.close()).catch(error => { audioError = error; });
    const total = Math.ceil(buffer.duration * FPS);
    for (let frame = 0; frame < total; frame++) {
      check();
      if (audioError) throw audioError;
      const time = frame / FPS;
      ctx.setTransform(WIDTH / 864, 0, 0, HEIGHT / 1536, 0, 0);
      draw(ctx, time, buffer);
      await video.add(time, Math.min(1 / FPS, buffer.duration - time));
      if (frame % 12 === 0 || frame === total - 1) {
        onProgress(Math.min(96, Math.floor((frame + 1) / total * 96)), 'Renderizando MP4…');
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    video.close();
    await audioTask;
    if (audioError) throw audioError;
    check();
    onProgress(98, 'Finalizando e verificando áudio e vídeo…');
    await out.finalize();
    check();
    const bytes = out.target.buffer;
    if (!bytes?.byteLength) throw new Error('O MP4 foi gerado sem conteúdo.');
    const blob = new Blob([bytes], { type: 'video/mp4' });
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
      const [audioTrack, videoTrack] = await Promise.all([input.getPrimaryAudioTrack(), input.getPrimaryVideoTrack()]);
      if (!audioTrack || !videoTrack) throw new Error('MP4 incompleto: falta áudio ou vídeo.');
      const durations = await Promise.all([audioTrack.computeDuration(), videoTrack.computeDuration()]);
      if (durations.some(d => !Number.isFinite(d) || Math.abs(d - buffer.duration) > 1)) {
        throw new Error('A duração do MP4 não corresponde à música original.');
      }
    } finally { input.dispose?.(); }
    check();
    onProgress(100, 'Vídeo pronto.');
    return blob;
  } catch (error) {
    if (out.state !== 'finalized' && out.state !== 'canceled') {
      try { await out.cancel(); } catch { /* preservar erro original */ }
    }
    throw error;
  }
}

export default function StudioFrame() {
  const frame = useRef(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return <div style={{ padding: 24, color: '#eee', background: '#090b17', minHeight: '100vh' }}>Carregando estúdio…</div>;
  return (
    <iframe
      ref={frame}
      title="NS Music Studio"
      srcDoc={playerDocument}
      onLoad={() => {
        const win = frame.current?.contentWindow;
        if (win && win.document.getElementById('c')) win.nsStudioEncode = encodeStudio;
      }}
      style={{ border: 0, display: 'block', width: '100%', height: '100dvh', background: '#090b17' }}
    />
  );
}
