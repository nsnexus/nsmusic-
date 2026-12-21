import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildFfmpegArgs,
  buildImageNormalizeArgs,
  generateConcatFileContent,
  normalizeImagesForSlideshow,
} from '../src/ffmpegRunner.js';

describe('FFmpeg Runner Module', () => {
  test('generateConcatFileContent formats images with correct duration', () => {
    const images = ['/tmp/img1.jpg', '/tmp/img2.jpg', '/tmp/img3.jpg'];
    const totalDuration = 30; // 30 seconds
    const content = generateConcatFileContent(images, totalDuration);

    assert.ok(content.includes("file '/tmp/img1.jpg'"), 'contains image 1');
    assert.ok(content.includes('duration 10'), 'duration per image is 10s');
    assert.ok(content.includes("file '/tmp/img3.jpg'"), 'contains last image');
  });

  test('buildFfmpegArgs creates valid command parameters', () => {
    const args = buildFfmpegArgs({
      concatFilePath: '/tmp/concat.txt',
      audioFilePath: '/tmp/audio.mp3',
      outputFilePath: '/tmp/output.mp4',
      width: 720,
      height: 1280
    });

    const argsStr = args.join(' ');
    assert.ok(argsStr.includes('-f concat'), 'uses concat demuxer');
    assert.ok(argsStr.includes('-i /tmp/concat.txt'), 'has concat input');
    assert.ok(argsStr.includes('-i /tmp/audio.mp3'), 'has audio input');
    assert.ok(argsStr.includes('libx264'), 'uses h264 codec');
    assert.ok(argsStr.includes('aac'), 'uses aac codec');
    assert.ok(argsStr.includes('720:1280'), 'scales to 720x1280 vertical');
    assert.ok(argsStr.includes('+faststart'), 'has web streaming optimization');
    assert.ok(argsStr.includes('-shortest'), 'stops on audio completion');

    const normArgs = buildFfmpegArgs({
      concatFilePath: '/tmp/concat.txt',
      audioFilePath: '/tmp/audio.mp3',
      outputFilePath: '/tmp/output.mp4',
      normalized: true,
    }).join(' ');
    assert.ok(normArgs.includes('scale=720:1280,format=yuv420p'), 'normalized pass uses lightweight scale');
  });

  test('buildImageNormalizeArgs builds single-frame 720x1280 jpeg filter', () => {
    const args = buildImageNormalizeArgs({
      inputPath: '/tmp/img_001.jpg',
      outputPath: '/tmp/norm_001.jpg',
    });
    const str = args.join(' ');
    assert.ok(str.includes('-frames:v 1'), 'extracts single frame');
    assert.ok(str.includes('boxblur=20:5'), 'applies background blur');
    assert.ok(str.includes('format=yuvj420p'), 'normalizes pixel format for jpeg');
  });

  test('normalizeImagesForSlideshow keeps valid images in order and skips corrupted ones', async () => {
    const out = await normalizeImagesForSlideshow(
      ['/tmp/a.jpg', '/tmp/b_corrupt.jpg', '/tmp/c.jpg'],
      '/tmp/job',
      async (args) => {
        if (args.includes('/tmp/b_corrupt.jpg')) throw new Error('corrupt');
      }
    );
    assert.deepEqual(out, [
      path.join('/tmp/job', 'norm_001.jpg'),
      path.join('/tmp/job', 'norm_003.jpg'),
    ]);

    await assert.rejects(async () => {
      await normalizeImagesForSlideshow(['/tmp/bad.jpg'], '/tmp/job', async () => {
        throw new Error('fail all');
      });
    }, /Nenhuma foto válida/);
  });
});
