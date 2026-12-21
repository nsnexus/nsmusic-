// Textos dos avisos automáticos dos chips, com variação (pedido do dono 17/12/2026: "se a gente mudar
// um pouco as mensagens acho que passa"). O WhatsApp marca como robô o número que manda o MESMO texto
// para muita gente; aqui cada aviso é montado por sorteio de abertura, corpo, fechamento e emojis,
// então dois clientes dificilmente recebem a mesma mensagem. O conteúdo (links, valores) não muda.

import { variar } from './humanizar.js';

const EMOJI_MUSICA = ['🎧', '🎶', '🎵', '✨', '💜'];

function saudacao(nome) {
  const n = nome ? `, ${nome}` : '';
  return variar([`Oi${n}!`, `Olá${n}!`, `Oi${n}, tudo bem?`, `Ei${n}!`, `Olá${n}, tudo certo?`, `Oii${n}!`]);
}

export function textoMusicaPronta({ nome = '', homenageado = 'alguém especial', url }) {
  const e = variar(EMOJI_MUSICA);
  const pronta = variar([
    `A música de ${homenageado} ficou pronta! ${e}`,
    `Terminei a música de ${homenageado}! ${e}`,
    `A homenagem pra ${homenageado} acabou de sair do estúdio ${e}`,
    `Ficou pronta a música de ${homenageado} ${e}`,
    `Saiu a música de ${homenageado}! ${e}`,
  ]);
  const versoes = variar([
    'Gravei 2 versões, com arranjos diferentes, pra você escolher.',
    'São 2 versões com arranjos diferentes — escolhe a que mais te tocar.',
    'Fiz duas versões diferentes pra você ouvir e escolher a favorita.',
    'Tem 2 versões, cada uma com um arranjo, pra você escolher.',
  ]);
  const ouvir = variar(['Ouve aqui:', 'Dá o play aqui:', 'É só abrir:', 'Escuta por aqui:', 'Tá aqui:']);
  const fecho = variar([
    'Se quiser ajustar alguma coisa (letra, ritmo), é só me responder por aqui.',
    'Qualquer ajuste que quiser, me chama aqui mesmo.',
    'Se precisar mudar algo, me fala por aqui que eu ajeito.',
    'Quer mudar alguma parte? É só me responder.',
  ]);
  return `${saudacao(nome)} ${pronta}\n\n${versoes} ${ouvir}\n${url}\n\n${fecho}`;
}

export function textoPagamentoAprovado({ nome = '', homenageado = 'alguém especial', url, downloads = [], temVideo = false, comAudio = false }) {
  const e = variar(['🎉', '✅', '🥳', '💚']);
  const pago = variar([
    `Seu pagamento foi confirmado ${e} A música de *${homenageado}* tá liberada.`,
    `Pagamento confirmado! ${e} A música de *${homenageado}* já é sua.`,
    `Caiu aqui o pagamento ${e} Liberei a música de *${homenageado}*.`,
    `Tudo certo com o pagamento ${e} A música de *${homenageado}* tá 100% liberada.`,
  ]);
  const rotuloBaixar = variar(['Baixar', 'Download', 'MP3']);
  const lista = downloads.map((l, i) => `🎵 *${rotuloBaixar} — Versão ${i + 1}:*\n${l}`).join('\n\n');
  const pagina = variar(['📱 *Página completa do pedido:*', '📱 *Tudo do seu pedido fica aqui:*', '📱 *Sua página:*']);
  const video = temVideo
    ? variar([
      `\n\n🎬 O vídeo também tá liberado — é só mandar de 10 a 20 fotos nessa mesma página.`,
      `\n\n🎬 Seu vídeo tá liberado! Manda de 10 a 20 fotos na página que eu sincronizo com a música.`,
    ])
    : variar([
      `\n\n🎬 Quer virar vídeo com as fotos de ${homenageado}? Sai por R$ 6,90 na mesma página.`,
      `\n\n🎬 Dá pra transformar num vídeo com fotos de ${homenageado} por R$ 6,90, tá na página.`,
    ]);
  const dica = variar([
    '💡 Se a página abrir dentro do WhatsApp, toca nos 3 pontinhos (no iPhone, na bússola 🧭) e escolhe *Abrir no navegador* pra baixar.',
    '💡 Não baixou? Abre o link no navegador: 3 pontinhos lá em cima (ou a bússola 🧭 no iPhone) → *Abrir no navegador*.',
  ]);
  const fecho = variar(['Qualquer coisa, me chama aqui! 💜', 'Precisando de algo, é só responder. 💜', 'Obrigado pela confiança! Qualquer dúvida, tô aqui. 💜']);
  // Pelos chips as músicas vão em áudio logo depois desta mensagem (pedido do dono em 20/12/2026):
  // no lugar da lista de links para baixar, só avisa que elas vêm aí e manda a página do pedido.
  if (comAudio) {
    // O link do pedido, o Instagram e o "compartilha" vão DEPOIS dos áudios (textoDepoisDosAudios).
    const abaixo = variar(['Seguem as músicas em áudio aqui embaixo 👇', 'Tô te mandando as músicas em áudio logo abaixo 👇', 'As músicas vão em áudio aqui embaixo, é só dar o play 👇']);
    return `${saudacao(nome)} ${pago}\n\n${abaixo}`;
  }
  return `${saudacao(nome)} ${pago}\n\n${lista ? `${lista}\n\n` : ''}${pagina}\n${url}${video}\n\n${dica}\n\n${fecho}`;
}

/** Abertura curta antes dos áudios, quando o cliente pede as músicas para o robô do chip. */
export function textoAntesDosAudios({ homenageado = '' }) {
  const quem = String(homenageado || '').trim();
  const de = quem ? ` de *${quem}*` : '';
  return variar([
    `Aqui estão as músicas${de}! 🎶 Seguem em áudio aqui embaixo 👇`,
    `Prontinho! As músicas${de} vão em áudio logo abaixo 👇🎧`,
    `Separei aqui as músicas${de} 🎶 É só dar o play 👇`,
  ]);
}

/**
 * Mensagem depois dos áudios: link do pedido completo, vídeo, convite para seguir no Instagram e para
 * mostrar o site aos amigos (pedido do dono em 20/12/2026).
 */
export function textoDepoisDosAudios({ url, homenageado = '', temVideo = null }) {
  const quem = String(homenageado || '').trim() || 'quem você ama';
  const pedido = variar([
    `📱 *Seu pedido completo* (MP3 para baixar, vídeo, carta e mais):\n${url}`,
    `📱 Tudo do seu pedido fica aqui (MP3, vídeo, carta...):\n${url}`,
    `📱 *Página do seu pedido* — dá pra baixar o MP3 e fazer o vídeo:\n${url}`,
  ]);
  const video = temVideo === true
    ? variar([`\n\n🎬 Seu vídeo tá liberado: é só mandar as fotos de ${quem} nessa mesma página.`, `\n\n🎬 O vídeo com fotos já tá liberado pra você, é na mesma página.`])
    : temVideo === false
      ? variar([`\n\n🎬 Dá pra virar um vídeo com as fotos de ${quem} pra postar no Status e no Reels, tá na página.`, `\n\n🎬 Que tal um vídeo com fotos de ${quem}? Fica perfeito pro Status e pro Reels, é na mesma página.`])
      : '';
  const insta = variar([
    '💜 Se ainda não segue a gente no Instagram, segue lá: instagram.com/_nsmusic',
    '💜 Ainda não segue a NS Music no Instagram? Chega mais: instagram.com/_nsmusic',
    '💜 Segue a gente no Instagram pra acompanhar as novidades: instagram.com/_nsmusic',
  ]);
  const amigos = variar([
    '🎁 Gostou? Mostra pros amigos: nsmusic.ia.br — dá pra fazer uma música dessas pra qualquer pessoa especial.',
    '🎁 Se curtiu, compartilha com quem você gosta: nsmusic.ia.br — vira presente pra aniversário, casamento, mãe, pai...',
    '🎁 Conhece alguém que ia amar uma música assim? Manda o site: nsmusic.ia.br',
  ]);
  return `${pedido}${video}\n\n${insta}\n\n${amigos}`;
}
