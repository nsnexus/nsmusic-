// Lado do celular do app de atendimento: endereço das faixas e o "Compartilhar" do Android
// (abre a lista de apps — WhatsApp, Telegram… — com o MP3 já anexado).

import { AUDIO_CACHE_VERSION } from './audioCacheVersion.js';

/** Endereço da faixa pelo proxy de áudio. `baixar` faz o servidor mandar como arquivo. */
export function urlDaFaixa(f, { baixar = false } = {}) {
  // `versao` muda a cada música nova: sem ela o celular entregava a versão antiga do próprio cache.
  const v = f.versao ? `${AUDIO_CACHE_VERSION}-${encodeURIComponent(f.versao)}` : AUDIO_CACHE_VERSION;
  const base = `/api/audio/proxy?orderId=${encodeURIComponent(f.orderId)}&faixa=${Number(f.faixa) || 0}&v=${v}`;
  return baixar ? `${base}&download=${encodeURIComponent(f.nomeArquivo)}` : base;
}

// MP3 já baixado nesta sessão: o 2º toque compartilha na hora.
const arquivos = new Map();
const chave = (f) => `${f.orderId}:${f.faixa}:${f.versao || ''}`;

export function faixaJaBaixada(f) {
  return arquivos.has(chave(f));
}

async function baixarArquivo(f, fetcher = fetch) {
  const pronto = arquivos.get(chave(f));
  if (pronto) return pronto;
  const res = await fetcher(urlDaFaixa(f, { baixar: true }));
  if (!res.ok) throw new Error(`audio_http_${res.status}`);
  const blob = await res.blob();
  if (!blob || blob.size < 1000) throw new Error('audio_vazio');
  const arquivo = new File([blob], f.nomeArquivo, { type: 'audio/mpeg' });
  arquivos.set(chave(f), arquivo);
  return arquivo;
}

/**
 * Abre o compartilhar do celular com o MP3.
 * @returns {Promise<'enviado'|'cancelado'|'toque_de_novo'|'sem_suporte'>}
 *   'toque_de_novo': o arquivo demorou a baixar e o Android exige um toque novo para abrir a lista.
 */
export async function compartilharFaixa(f, { nav = globalThis.navigator, fetcher = fetch } = {}) {
  const arquivo = await baixarArquivo(f, fetcher);
  if (!nav?.share || !nav.canShare?.({ files: [arquivo] })) return 'sem_suporte';
  try {
    await nav.share({ files: [arquivo], title: f.nomeArquivo });
    return 'enviado';
  } catch (err) {
    if (err?.name === 'AbortError') return 'cancelado';
    if (err?.name === 'NotAllowedError') return 'toque_de_novo';
    throw err;
  }
}
