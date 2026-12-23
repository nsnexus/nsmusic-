// Rewrites / generates short, warm, human-like WhatsApp attendant replies
// grounded strictly in real order facts. Falls back cleanly to the provided
// deterministic text whenever AI is unavailable or drops a required URL.

import { runTextCompletion } from './gemini.js';

const MAX_HISTORICO = 8;

const SYSTEM_PROMPT = `Você é um atendente humano da NS Music (estúdio de músicas personalizadas com IA) conversando pelo WhatsApp.

Como você escreve:
- Português do Brasil natural, caloroso, educado e direto — igual uma pessoa de verdade digitando no WhatsApp.
- Mensagens curtas (1 a 3 frases, no máximo ~350 caracteres). Use no máximo 1 ou 2 emojis, sem exagerar.
- NUNCA pareça um robô: não use menus numerados, não repita frases que já apareceram nas suas últimas mensagens do histórico, não comece sempre com "Oi, <nome>! Tudo bem?".
- Leia o histórico da conversa e responda exatamente ao que o cliente disse agora.

Regras rígidas (nunca quebre):
- NÃO invente preços, prazos, promoções, status de pagamento ou promessas que não estejam nos FATOS.
- NÃO diga que um pagamento foi aprovado/caiu a menos que esteja escrito nos FATOS.
- Se houver um LINK nos FATOS, inclua esse LINK exatamente como está (caractere por caractere).
- Retorne APENAS a mensagem pronta para enviar ao cliente (sem aspas, sem explicações).`;

export function acrescentarAoHistorico(historico, de, texto, agora = new Date().toISOString(), { max = MAX_HISTORICO, letras = 400 } = {}) {
  const limpo = String(texto || '').trim().slice(0, letras);
  if (!limpo) return Array.isArray(historico) ? historico.slice(-max) : [];
  const lista = Array.isArray(historico) ? [...historico] : [];
  lista.push({ de, texto: limpo, em: agora });
  return lista.slice(-max);
}

function formatarHistorico(historico = []) {
  const itens = Array.isArray(historico) ? historico.slice(-6) : [];
  if (!itens.length) return '(primeira mensagem desta conversa)';
  return itens
    .map((m) => `${m.de === 'cliente' ? 'Cliente' : 'Você'}: ${String(m.texto || '').replace(/\s+/g, ' ').slice(0, 260)}`)
    .join('\n');
}

function extrairUrls(texto) {
  return String(texto || '').match(/https?:\/\/[^\s)]+/gi) || [];
}

/**
 * Gera uma resposta natural mantendo os fatos e URLs obrigatórios intactos.
 * Se a IA estiver indisponível ou descartar alguma URL obrigatória, devolve `fallback`.
 */
export async function humanizarResposta({
  mensagemCliente,
  objetivo,
  fatos = '',
  historico = [],
  fallback = '',
  env = {},
  completar = runTextCompletion,
}) {
  const temChave = Boolean(
    env?.OPENAI_API_KEY || process.env.OPENAI_API_KEY
    || env?.GEMINI_API_KEYS || process.env.GEMINI_API_KEYS
    || env?.GEMINI_API_KEY || process.env.GEMINI_API_KEY
  );
  if (!temChave && completar === runTextCompletion) return fallback;

  const userPrompt = [
    fatos ? `FATOS (única fonte de verdade):\n${fatos}` : '',
    `HISTÓRICO RECENTE:\n${formatarHistorico(historico)}`,
    `ÚLTIMA MENSAGEM DO CLIENTE:\n"${String(mensagemCliente || '').slice(0, 400)}"`,
    `O QUE VOCÊ DEVE RESPONDER/FAZER AGORA:\n${objetivo}`,
  ].filter(Boolean).join('\n\n');

  try {
    const gerada = String(await completar(SYSTEM_PROMPT, userPrompt, env) || '').trim();
    if (!gerada || gerada.length > 900) return fallback;

    const urlsObrigatorias = extrairUrls(fallback);
    if (urlsObrigatorias.some((u) => !gerada.includes(u))) {
      return fallback;
    }
    return gerada;
  } catch (err) {
    console.warn('[humanizarResposta] Usando resposta padrão:', err?.message);
    return fallback;
  }
}
