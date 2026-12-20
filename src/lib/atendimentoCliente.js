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

/**
 * Abre o compartilhar do celular com VÁRIOS MP3 de uma vez (pedido do dono 18/12/2026: em vez de
 * tocar em cada faixa, um botão que já manda as duas músicas para o cliente no WhatsApp).
 * Baixa todas em paralelo; mesmas respostas de compartilharFaixa.
 * @returns {Promise<'enviado'|'cancelado'|'toque_de_novo'|'sem_suporte'>}
 */
export async function compartilharFaixas(faixas, { texto = '', nav = globalThis.navigator, fetcher = fetch } = {}) {
  const lista = (faixas || []).filter(Boolean);
  if (!lista.length) return 'sem_suporte';
  const files = await Promise.all(lista.map((f) => baixarArquivo(f, fetcher)));
  if (!nav?.share || !nav.canShare?.({ files })) return 'sem_suporte';
  // Com a mensagem junto, o WhatsApp põe o texto como legenda. Se o celular não aceitar arquivo +
  // texto no mesmo envio, manda só os arquivos (melhor que não mandar nada).
  const dados = texto && nav.canShare({ files, text: texto }) ? { files, text: texto } : { files };
  try {
    await nav.share({ ...dados, title: files.map((a) => a.name).join(', ') });
    return 'enviado';
  } catch (err) {
    if (err?.name === 'AbortError') return 'cancelado';
    if (err?.name === 'NotAllowedError') return 'toque_de_novo';
    throw err;
  }
}

export function faixasJaBaixadas(faixas) {
  return (faixas || []).length > 0 && faixas.every((f) => arquivos.has(chave(f)));
}

export const INSTAGRAM_NSMUSIC = 'https://instagram.com/_nsmusic';

/** Mensagem que vai junto com as músicas no "Compartilhar as 2 músicas" (pedido do dono 19/12/2026). */
export function mensagemDeAgradecimento({ cliente = '', homenageado = '' } = {}) {
  const nome = String(cliente || '').trim().split(/\s+/)[0];
  const para = homenageado ? ` para ${homenageado}` : '';
  return [
    `Oi${nome ? `, ${nome}` : ''}! 💜 Muito obrigado por escolher a NS Music!`,
    '',
    `Aqui estão as suas músicas${para}. Espero que emocione muito! 🎶`,
    '',
    `Se puder, segue a gente no Instagram: ${INSTAGRAM_NSMUSIC}`,
    'E se gravar a reação de quem recebeu, manda pra gente! 🥹',
  ].join('\n');
}

/**
 * Texto do "Mandar direto pro cliente" (pedido do dono 20/12/2026): abre a conversa do cliente no
 * WhatsApp já com o agradecimento e os links das músicas. O WhatsApp não deixa um site anexar
 * arquivo numa conversa escolhida — por isso aqui as músicas vão como link para baixar.
 * @param {{cliente?: string, homenageado?: string, links?: string[], pagina?: string}} p
 */
export function mensagemComMusicas({ cliente = '', homenageado = '', links = [], pagina = '' } = {}) {
  const nome = String(cliente || '').trim().split(/\s+/)[0];
  const para = homenageado ? ` para ${homenageado}` : '';
  const linhas = [
    `Oi${nome ? `, ${nome}` : ''}! 💜 Muito obrigado por escolher a NS Music!`,
    '',
    `Aqui estão as suas músicas${para} 🎶`,
    '',
    ...links.map((l, i) => `🎵 Versão ${i + 1}: ${l}`),
  ];
  if (pagina) linhas.push('', `Página completa (vídeo e mais): ${pagina}`);
  linhas.push(
    '',
    '💡 Se o link abrir dentro do WhatsApp e não baixar, toque nos 3 pontinhos e escolha *Abrir no navegador*.',
    '',
    `Se puder, segue a gente no Instagram: ${INSTAGRAM_NSMUSIC}`,
    'E se gravar a reação de quem recebeu, manda pra gente! 🥹',
  );
  return linhas.join('\n');
}
