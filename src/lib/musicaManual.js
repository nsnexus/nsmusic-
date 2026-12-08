// Música enviada à mão pelo painel (/admin/pedidos/[id]): quando a geração some ou o link
// temporário do provedor expira e o dono tem o MP3 (ex.: a cliente baixou antes — 08/12/2026).
// O arquivo vai para o R2 (endereço definitivo) e vira uma versão nova e ativa do pedido, sem
// apagar as anteriores. Não mexe em pagamento nem manda WhatsApp: o dono manda pelo botão.

import { appendAudioHistory } from './audioHistory.js';

export const MAX_MUSICA_MANUAL_BYTES = 25 * 1024 * 1024;

/** MP3 de verdade: começa com a etiqueta ID3 ou com um quadro de áudio MPEG. */
export function ehMp3(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length < 4) return false;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return true; // "ID3"
  return b[0] === 0xff && (b[1] & 0xe0) === 0xe0;
}

export function caminhoMusicaManual(orderId, agoraMs) {
  return `audios/${orderId}/manual_${agoraMs}-v1.mp3`;
}

/** Campos do pedido depois do envio manual (a versão nova fica ativa; as antigas, no histórico). */
export function atualizacaoComMusicaManual(pedido, url, agora = new Date()) {
  const taskId = `manual_${agora.getTime()}`;
  const historico = appendAudioHistory(pedido, [{ audio_url: url }], taskId, 'manual')
    .map((v) => (v.taskId === taskId ? { ...v, source: 'manual', audioFiles: [url], audioUrl: url, active: true } : { ...v, active: false }));
  const iso = agora.toISOString();
  return {
    audioUrl: url,
    audioFiles: [url],
    audioIds: [],
    audioHistory: historico,
    sunoTaskId: taskId,
    sunoProvider: 'manual',
    productionStatus: 'AUDIO_GERADO',
    sunoError: null,
    audioArchivedAt: iso,
    audioArchiving: false,
    audioArchiveFailedAt: null,
    updatedAt: iso,
  };
}
