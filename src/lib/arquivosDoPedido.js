// Arquivos prontos de um pedido que dá para mandar pelo WhatsApp: vídeo com fotos, karaokê e playback.
//
// Cada um pode ter sido salvo por dois caminhos, com nomes diferentes: pelo aparelho do cliente
// (/api/video/upload → videos/<id>/video_<ms>.mp4) ou pela VPS (workers/video-generator →
// videos/<id>-<ms>.mp4). Até 31/12/2026 só o primeiro era reconhecido, e a atendente dizia que o
// vídeo montado na VPS não existia.
//
// O videoUrl pode ser escrito pelo navegador do cliente: por isso o nome tem que ser de um arquivo
// DESTE pedido, e o link mandado é sempre refeito com o nosso endereço, depois de conferir no R2.

const PADROES = {
  video: (id) => [`videos/${id}/video_(\\d{10,})\\.(mp4|webm)`, `videos/${id}-(\\d{10,})\\.(mp4)`],
  karaoke: (id) => [`videos/${id}/karaoke_(\\d{10,})\\.(mp4|webm)`, `videos/karaoke_${id}-(\\d{10,})\\.(mp4)`, `videos/karaoke_${id}_com_voz-(\\d{10,})\\.(mp4)`],
  playback: (id) => [`playback/${id}-(\\d{10,})\\.(mp3)`],
};

/** @returns {{chave: string, em: number, ext: string} | null} null = não é arquivo deste pedido */
export function lerArquivo(url, pedidoId, tipo) {
  const id = String(pedidoId || '');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
  const limpa = String(url || '').split(/[?#]/)[0];
  for (const padrao of PADROES[tipo]?.(id) || []) {
    const m = limpa.match(new RegExp(`^https?://[^/]+/(${padrao})$`));
    if (m) return { chave: m[1], em: Number(m[2]), ext: m[3] };
  }
  return null;
}

/** Link do arquivo no nosso armazenamento, ou '' se ele não existe lá. */
export async function linkDoArquivo(url, pedidoId, tipo, env = {}) {
  const arquivo = lerArquivo(url, pedidoId, tipo);
  const base = String(env?.R2_PUBLIC_URL || process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (!arquivo || !base || !env?.nsmusic_media?.head) return '';
  try {
    return (await env.nsmusic_media.head(arquivo.chave)) ? `${base}/${arquivo.chave}` : '';
  } catch {
    return '';
  }
}
