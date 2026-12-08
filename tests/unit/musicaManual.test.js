import { describe, it, expect } from 'vitest';
import { ehMp3, caminhoMusicaManual, atualizacaoComMusicaManual } from '@/lib/musicaManual';

describe('música enviada à mão pelo painel (08/12/2026)', () => {
  it('aceita MP3 com ID3 ou quadro MPEG e recusa o resto', () => {
    expect(ehMp3(new Uint8Array([0x49, 0x44, 0x33, 0x04]))).toBe(true);
    expect(ehMp3(new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBe(true);
    expect(ehMp3(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe(false); // WAV
    expect(ehMp3(new Uint8Array([0x3c, 0x68, 0x74, 0x6d]))).toBe(false); // <htm
    expect(ehMp3(new Uint8Array([0xff]))).toBe(false);
  });

  it('caminho definitivo no R2, dentro da pasta do pedido', () => {
    expect(caminhoMusicaManual('abc', 123)).toBe('audios/abc/manual_123-v1.mp3');
  });

  it('vira a versão ativa e mantém as anteriores no histórico', () => {
    const pedido = {
      id: 'abc', paymentStatus: 'PAGAMENTO_APROVADO', sunoTaskId: 't1', audioUrl: 'https://kie/expirado.mp3',
      audioFiles: ['https://kie/expirado.mp3'], audioIds: ['x'],
      audioHistory: [{ id: 't1', taskId: 't1', audioUrl: 'https://kie/expirado.mp3', audioFiles: ['https://kie/expirado.mp3'], createdAt: '2026-12-01T10:00:00.000Z' }],
    };
    const agora = new Date('2026-12-08T21:00:00.000Z');
    const u = atualizacaoComMusicaManual(pedido, 'https://r2/audios/abc/manual_1-v1.mp3', agora);
    expect(u.audioUrl).toBe('https://r2/audios/abc/manual_1-v1.mp3');
    expect(u.audioFiles).toEqual(['https://r2/audios/abc/manual_1-v1.mp3']);
    expect(u.audioIds).toEqual([]);
    expect(u.productionStatus).toBe('AUDIO_GERADO');
    expect(u).not.toHaveProperty('paymentStatus');
    expect(u.audioHistory).toHaveLength(2);
    const ativas = u.audioHistory.filter((v) => v.active);
    expect(ativas).toHaveLength(1);
    expect(ativas[0]).toMatchObject({ source: 'manual', taskId: `manual_${agora.getTime()}` });
    expect(u.audioHistory.some((v) => v.taskId === 't1')).toBe(true);
  });
});
