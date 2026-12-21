if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = class WebSocketPolyfill {};
}
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { AsyncQueue } from './src/queue.js';
import { downloadJobAssets } from './src/downloader.js';
import { renderSlideshowVideo, renderPreviewVideo } from './src/ffmpegRunner.js';
import { uploadVideoToR2 } from './src/r2Uploader.js';
import { updateOrderStatus } from './src/orderUpdater.js';
import fs from 'node:fs/promises';
import { uploadFileToR2 } from './src/r2Uploader.js';
import { getSyncedLyrics } from './src/lyricsTiming.js';
import { buildSlideshowLyricsAss, pickAccent } from './src/assLyrics.js';
import { renderKaraokeVideo, swapAudio, separateVocals, getAverageColor } from './src/karaokeRenderer.js';

/** Baixa um arquivo para o disco (áudio extra, playback já pronto etc.). */
async function downloadTo(url, filePath) {
  const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`Falha ao baixar arquivo: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error('Arquivo baixado está vazio');
  await fs.writeFile(filePath, buf);
  return filePath;
}

export function createApp(config = process.env) {
  const app = express();
  const maxConcurrency = parseInt(config.MAX_CONCURRENT_JOBS || '2', 10);
  const queue = new AsyncQueue(maxConcurrency);
  const secretToken = config.VPS_VIDEO_SECRET;

  app.use(express.json({ limit: '10mb' }));

  // Middleware de log simples
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      console.log(`[HTTP] ${req.method} ${req.url} -> ${res.statusCode} (${Date.now() - start}ms)`);
    });
    next();
  });

  // Health check público (para monitoramento, docker compose e balancer)
  app.get('/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'nsmusic-video-generator',
      queue: queue.getStats(),
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // Middleware de autenticação por token secreto
  const authMiddleware = (req, res, next) => {
    if (!secretToken) {
      console.warn('[Security] AVISO: VPS_VIDEO_SECRET não configurado. Bloqueando requisição.');
      return res.status(500).json({ error: 'Configuração de segurança pendente no servidor.' });
    }

    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!token || token !== secretToken) {
      return res.status(401).json({ error: 'Token de autorização inválido ou ausente.' });
    }
    next();
  };

  // Endpoint de solicitação de renderização
  app.post('/render', authMiddleware, async (req, res) => {
    const { orderId, imageUrls, audioUrl, title, lyrics } = req.body || {};

    if (!orderId) {
      return res.status(400).json({ error: 'orderId é obrigatório' });
    }
    if (!audioUrl) {
      return res.status(400).json({ error: 'audioUrl é obrigatório' });
    }
    if (!Array.isArray(imageUrls) || imageUrls.length === 0) {
      return res.status(400).json({ error: 'imageUrls deve ser um array com pelo menos 1 foto' });
    }

    if (queue.isOrderProcessing(orderId)) {
      return res.status(409).json({
        error: 'Este pedido já está sendo processado na fila de renderização.',
        orderId,
      });
    }

    // Responde 202 Accepted imediatamente para liberar o cliente/Next.js
    res.status(202).json({
      success: true,
      message: 'Geração de vídeo enfileirada com sucesso',
      orderId,
      queue: queue.getStats(),
    });

    // Processamento assíncrono na fila da VPS
    queue.enqueue(orderId, async () => {
      console.log(`[Job:${orderId}] 🎬 Iniciando processamento do vídeo para "${title || orderId}"...`);
      let assetContext = null;
      let jobFinalized = false;
      let lastScaledProgress = 30;

      try {
        // 1. Marca status GERANDO no Supabase
        await updateOrderStatus(orderId, { status: 'GERANDO', progress: 10 }, config);

        // 2. Download dos assets (fotos e MP3)
        console.log(`[Job:${orderId}] Baixando ${imageUrls.length} fotos e o áudio...`);
        assetContext = await downloadJobAssets(orderId, imageUrls, audioUrl);
        await updateOrderStatus(orderId, { status: 'GERANDO', progress: 30 }, config);

        // 3. Letra sincronizada (opcional): sem letra ou sem como sincronizar, o vídeo sai só com fotos
        let assSubtitleFilePath = null;
        if (typeof lyrics === 'string' && lyrics.trim()) {
          const synced = await getSyncedLyrics({ lyrics, audioFilePath: assetContext.audioFile, config });
          console.log(`[Job:${orderId}] Letra: ${synced.lines.length} linhas (fonte: ${synced.source})`);
          if (synced.lines.length) {
            const accent = pickAccent(await getAverageColor(assetContext.imageFiles[0]));
            assSubtitleFilePath = path.join(assetContext.workDir, 'letra.ass');
            await fs.writeFile(assSubtitleFilePath, buildSlideshowLyricsAss({ lines: synced.lines, accent }), 'utf8');
          }
        }

        // 4. Renderização com FFmpeg
        const outputMp4Path = path.join(assetContext.workDir, `video_${orderId}.mp4`);
        console.log(`[Job:${orderId}] Iniciando renderização FFmpeg...`);

        await renderSlideshowVideo({
          imageFiles: assetContext.imageFiles,
          audioFile: assetContext.audioFile,
          outputFilePath: outputMp4Path,
          assSubtitleFilePath,
          onProgress: async (percent) => {
            if (jobFinalized) return;
            // Converte progresso do FFmpeg (0-100) para escala global (30% - 85%)
            const scaledProgress = 30 + Math.round((percent * 55) / 100);
            if (scaledProgress <= lastScaledProgress) return;
            lastScaledProgress = scaledProgress;
            await updateOrderStatus(orderId, { status: 'GERANDO', progress: scaledProgress }, config).catch(() => {});
          },
        });

        // 4. Upload para o Cloudflare R2
        console.log(`[Job:${orderId}] Fazendo upload do MP4 gerado para o Cloudflare R2...`);
        await updateOrderStatus(orderId, { status: 'GERANDO', progress: 90 }, config);
        const videoUrl = await uploadVideoToR2(outputMp4Path, orderId, config);

        // 5. Conclui com sucesso no Supabase
        jobFinalized = true;
        await updateOrderStatus(orderId, {
          status: 'CONCLUIDO',
          progress: 100,
          videoUrl,
        }, config);

        console.log(`[Job:${orderId}] ✅ Vídeo finalizado com sucesso! URL: ${videoUrl}`);

      } catch (jobErr) {
        jobFinalized = true;
        console.error(`[Job:${orderId}] ❌ Erro durante a renderização:`, jobErr);
        await updateOrderStatus(orderId, {
          status: 'ERRO',
          error: jobErr?.message || 'Falha na renderização do vídeo',
        }, config).catch(() => {});
      } finally {
        // 6. Limpeza dos arquivos temporários locais
        if (assetContext?.cleanup) {
          await assetContext.cleanup();
        }
      }
    }).catch(err => {
      console.error(`[Job:${orderId}] Erro geral na execução da fila:`, err?.message);
    });
  });

  // Endpoint de renderização do Vídeo Karaokê (vertical 1080x1920, estilo player)
  app.post('/render-karaoke', authMiddleware, async (req, res) => {
    const { orderId, audioUrl, playbackUrl, coverUrl, lyrics, title } = req.body || {};

    if (!orderId) {
      return res.status(400).json({ error: 'orderId é obrigatório' });
    }
    if (!audioUrl) {
      return res.status(400).json({ error: 'audioUrl é obrigatório' });
    }

    if (queue.isOrderProcessing(`karaoke_${orderId}`)) {
      return res.status(409).json({
        error: 'O karaokê deste pedido já está sendo processado na fila.',
        orderId,
      });
    }

    res.status(202).json({
      success: true,
      message: 'Renderização do karaokê enfileirada com sucesso',
      orderId,
      queue: queue.getStats(),
    });

    queue.enqueue(`karaoke_${orderId}`, async () => {
      console.log(`[Karaoke:${orderId}] 🎤 Iniciando karaokê...`);
      let assetContext = null;
      const step = (karaokeProgress) =>
        updateOrderStatus(orderId, { karaokeStatus: 'GERANDO', karaokeProgress }, config).catch(() => {});

      try {
        await step(5);
        // Capa (ou ícone padrão) + áudio original com voz
        assetContext = await downloadJobAssets(orderId, [coverUrl || config.KARAOKE_FALLBACK_COVER || 'https://nsmusic.pages.dev/icon.png'], audioUrl);
        const workDir = assetContext.workDir;
        const originalAudio = assetContext.audioFile;
        await step(15);

        // 1. Instrumental: usa o playback pronto do pedido; senão separa a voz aqui com Demucs
        // (a faixa só de voz também ajuda o Whisper a achar o tempo de cada palavra)
        let playbackAudio;
        let vocalsAudio = null;
        if (playbackUrl && playbackUrl !== audioUrl) {
          playbackAudio = await downloadTo(playbackUrl, path.join(workDir, 'playback_pronto.mp3'));
        } else {
          console.log(`[Karaoke:${orderId}] Separando a voz com Demucs...`);
          const stems = await separateVocals({ audioPath: originalAudio, workDir, config });
          playbackAudio = stems.instrumentalMp3;
          vocalsAudio = stems.vocalsWav;
        }
        await step(45);

        // 2. Letra sincronizada (Whisper aqui na VPS). Texto sempre da letra oficial do pedido.
        const synced = await getSyncedLyrics({
          lyrics: lyrics || '', audioFilePath: originalAudio, vocalsFilePath: vocalsAudio, config,
        });
        console.log(`[Karaoke:${orderId}] Letra: ${synced.lines.length} linhas (fonte: ${synced.source})`);
        if (!synced.lines.length && lyrics) {
          throw new Error('Não foi possível sincronizar a letra (Whisper da VPS falhou — veja o log do worker)');
        }
        await step(55);

        // 3. Vídeo sem voz (principal) e versão com voz (mesma imagem, troca só o áudio)
        const songTitle = title || 'Karaokê';
        const semVoz = path.join(workDir, `karaoke_${orderId}.mp4`);
        await renderKaraokeVideo({
          coverPath: assetContext.imageFiles[0],
          audioPath: playbackAudio,
          lines: synced.lines,
          title: songTitle,
          workDir,
          outputPath: semVoz,
          onProgress: (p) => step(55 + Math.round((p * 30) / 100)),
        });
        const comVoz = path.join(workDir, `karaoke_${orderId}_com_voz.mp4`);
        await swapAudio({ videoPath: semVoz, audioPath: originalAudio, outputPath: comVoz });
        await step(90);

        const karaokeUrl = await uploadVideoToR2(semVoz, orderId, config, { kind: 'karaoke' });
        let karaokeComVozUrl = null;
        try {
          karaokeComVozUrl = await uploadFileToR2(comVoz, `videos/karaoke_${orderId}_com_voz-${Date.now()}.mp4`, 'video/mp4', config);
        } catch (err) {
          console.warn(`[Karaoke:${orderId}] Versão com voz não foi enviada: ${err?.message}`);
        }

        await updateOrderStatus(orderId, {
          karaokeStatus: 'CONCLUIDO',
          karaokeProgress: 100,
          karaokeUrl,
          karaokeError: null,
          extras: { karaokeComVozUrl, karaokeLyricsSource: synced.source },
        }, config);

        console.log(`[Karaoke:${orderId}] ✅ Karaokê pronto: ${karaokeUrl}`);
      } catch (err) {
        console.error(`[Karaoke:${orderId}] ❌ Erro ao renderizar karaokê:`, err?.message, err?.details ? err.details.slice(-500) : '');
        await updateOrderStatus(orderId, {
          karaokeStatus: 'ERRO',
          karaokeError: err?.message || 'Falha ao gerar o karaokê',
        }, config).catch(() => {});
      } finally {
        if (assetContext?.cleanup) {
          await assetContext.cleanup();
        }
      }
    }).catch(err => {
      console.error(`[Karaoke:${orderId}] Erro na fila do karaokê:`, err?.message);
    });
  });

  // Playback: separa a voz com Demucs e grava playback_url/playback_status no pedido.
  // Mesmo contrato do serviço de áudio antigo (/audio/separate): { orderId, audioUrl } → 202.
  app.post('/separate', authMiddleware, async (req, res) => {
    const { orderId, audioUrl } = req.body || {};
    if (!orderId) return res.status(400).json({ error: 'orderId é obrigatório' });
    if (!audioUrl) return res.status(400).json({ error: 'audioUrl é obrigatório' });

    const jobKey = `playback_${orderId}`;
    if (queue.isOrderProcessing(jobKey)) {
      return res.status(202).json({ success: true, alreadyRunning: true, orderId });
    }

    res.status(202).json({ success: true, message: 'Separação de voz enfileirada', orderId, queue: queue.getStats() });

    queue.enqueue(jobKey, async () => {
      const os = await import('node:os');
      const workDir = path.join(config.TEMP_DIR || path.join(os.tmpdir(), 'video-jobs'), `playback-${orderId}-${Date.now()}`);
      try {
        await fs.mkdir(workDir, { recursive: true });
        const source = await downloadTo(audioUrl, path.join(workDir, 'original.mp3'));
        console.log(`[Playback:${orderId}] Separando a voz com Demucs...`);
        const { instrumentalMp3 } = await separateVocals({ audioPath: source, workDir, config });
        const playbackUrl = await uploadFileToR2(instrumentalMp3, `playback/${orderId}-${Date.now()}.mp3`, 'audio/mpeg', config);
        await updateOrderStatus(orderId, { playbackStatus: 'READY', playbackUrl, playbackError: null }, config);
        console.log(`[Playback:${orderId}] ✅ Playback pronto: ${playbackUrl}`);
      } catch (err) {
        console.error(`[Playback:${orderId}] ❌ Falha:`, err?.message);
        await updateOrderStatus(orderId, { playbackStatus: 'FAILED', playbackError: err?.message || 'Falha na separação' }, config).catch(() => {});
      } finally {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    }).catch((err) => console.error(`[Playback:${orderId}] Erro na fila:`, err?.message));
  });

  // Endpoint de solicitação de renderização de prévia de 60s leve para WhatsApp
  app.post('/render-preview', authMiddleware, async (req, res) => {
    const { orderId, coverUrl, audioUrl, duration = 60, title, sync = false } = req.body || {};

    if (!orderId) {
      return res.status(400).json({ error: 'orderId é obrigatório' });
    }
    if (!audioUrl) {
      return res.status(400).json({ error: 'audioUrl é obrigatório' });
    }
    if (!coverUrl) {
      return res.status(400).json({ error: 'coverUrl é obrigatório' });
    }

    const jobKey = `preview_${orderId}`;
    if (queue.isOrderProcessing(jobKey)) {
      return res.status(409).json({
        error: 'A prévia deste pedido já está sendo processada.',
        orderId,
      });
    }

    const runPreviewJob = async () => {
      console.log(`[Preview:${orderId}] 🎵 Iniciando renderização da prévia de ${duration}s para "${title || orderId}"...`);
      let assetContext = null;

      try {
        await updateOrderStatus(orderId, { previewVideoStatus: 'GERANDO' }, config).catch(() => {});

        // Baixa a imagem da capa e o áudio
        assetContext = await downloadJobAssets(orderId, [coverUrl], audioUrl);

        const outputMp4Path = path.join(assetContext.workDir, `preview_${orderId}.mp4`);

        await renderPreviewVideo({
          coverFile: assetContext.imageFiles[0],
          audioFile: assetContext.audioFile,
          outputFilePath: outputMp4Path,
          duration: Math.min(Math.max(Number(duration) || 60, 15), 90),
          width: 540,
          height: 540,
        });

        // Checa tamanho gerado
        const fsPromises = await import('node:fs/promises');
        const stat = await fsPromises.stat(outputMp4Path);
        const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
        console.log(`[Preview:${orderId}] 📦 Tamanho final da prévia: ${sizeMb} MB`);

        // Upload para o Cloudflare R2
        const previewUrl = await uploadVideoToR2(outputMp4Path, orderId, config, { kind: 'preview' });

        // Atualiza pedido no Supabase
        await updateOrderStatus(orderId, {
          previewVideoUrl: previewUrl,
          previewVideoStatus: 'CONCLUIDO',
        }, config).catch(() => {});

        console.log(`[Preview:${orderId}] ✅ Prévia pronta (${sizeMb} MB)! URL: ${previewUrl}`);
        return { success: true, previewUrl, sizeMb, duration };

      } catch (err) {
        console.error(`[Preview:${orderId}] ❌ Erro ao gerar prévia:`, err);
        await updateOrderStatus(orderId, {
          previewVideoStatus: 'ERRO',
        }, config).catch(() => {});
        throw err;
      } finally {
        if (assetContext?.cleanup) {
          await assetContext.cleanup();
        }
      }
    };

    if (sync) {
      try {
        const result = await runPreviewJob();
        return res.json(result);
      } catch (err) {
        return res.status(500).json({ error: err.message || 'Erro ao renderizar prévia' });
      }
    }

    res.status(202).json({
      success: true,
      message: 'Renderização de prévia enfileirada com sucesso',
      orderId,
      queue: queue.getStats(),
    });

    queue.enqueue(jobKey, runPreviewJob).catch(err => {
      console.error(`[Preview:${orderId}] Erro geral na fila:`, err?.message);
    });
  });

  return { app, queue };
}

// Inicia o servidor se executado diretamente
const isDirectRun = process.argv[1] && (process.argv[1].endsWith('server.js') || process.argv[1].includes('server.js'));
if (isDirectRun) {
  const PORT = process.env.PORT || 3100;
  const { app } = createApp(process.env);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 [NSMusic Video Generator] Servidor rodando na porta ${PORT}`);
    console.log(`📡 Healthcheck: http://localhost:${PORT}/health`);
  });
}
