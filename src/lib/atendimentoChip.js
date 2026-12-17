// Atendimento automático nos chips da frota (pedido do dono 17/12/2026: "tô perdendo muito tempo
// atendendo cliente"). O cliente escreve para o chip dele e a IA resolve: cadê a música, não consigo
// baixar, vídeo, paguei e não liberou, ajustar letra, trocar ritmo. Ajuste antes de pagar é de graça
// (decisão do dono), dentro do teto de regerações grátis de src/lib/agentTools.js.
//
// O que a IA não resolve vai para o número ADM (o WhatsApp de atendimento do dono): o cliente recebe
// o link wa.me do ADM e a IA fica pausada para ele por 12 h. O dono só entra em última instância.
//
// Quando o dono responde à mão pelo celular do chip, a IA também pausa (tratado no webhook).

import { tentarAtenderSuporte } from './agentSuporte.js';
import { carregarContextoDoCliente, regerarMusica, montarLinksDaMusica } from './agentTools.js';
import { findOrderByIdOrNumber } from './orderLookup.js';
import { avisosNaFila, tirarDaFila, telefoneCanonico } from './frotaWhatsapp.js';
import { DICA_NAVEGADOR } from './agentSuporte.js';
import { pauseAgentForPhone, isAgentPausedForPhone } from './whatsappAgent.js';
import { sendWhatsAppTextMessage, sendWhatsAppPresence, resolveCriarUrl } from './whatsapp.js';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite.js';
import { getSupabaseEdge } from './supabase-edge.js';
import { dormir, entre } from './humanizar.js';

const VALIDADE_ESPERA_MS = 2 * 60 * 60 * 1000;
const INTERVALO_SEM_CONTEXTO_MS = 6 * 60 * 60 * 1000;
const CONFIRMA_GRAVAR = /^(sim|s|pode|pode gravar|grava|gravar|pode mandar|manda|bora|aprovo|aprovado|ok|okay|ficou (otima|ótima|linda|perfeita|boa)|amei|adorei|perfeito|perfeita|gostei|show|top|isso)\b/i;

export function confirmaGravar(texto) {
  return CONFIRMA_GRAVAR.test(String(texto || '').trim().normalize('NFC'));
}

function chaveConversa(telefone) {
  return `frota_conversa_${telefoneCanonico(telefone)}`;
}

async function lerConversa(supabase, telefone) {
  if (!supabase) return {};
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', chaveConversa(telefone)).maybeSingle();
    return data?.valor || {};
  } catch (e) {
    return {};
  }
}

async function gravarConversa(supabase, telefone, valor) {
  if (!supabase) return;
  try {
    await supabase.from('config').upsert({ chave: chaveConversa(telefone), valor, updated_at: new Date().toISOString() });
  } catch (e) {
    console.warn('[atendimentoChip] Não deu para gravar o estado da conversa:', e?.message);
  }
}

async function numeroAdm(env) {
  const cfg = await lerConfigSite(env).catch(() => ({}));
  return normalizarNumeroWhatsapp(cfg?.whatsappSuporte) || WHATSAPP_SUPORTE_PADRAO;
}

export function mensagemParaAdm(adm) {
  return `Isso eu vou passar pra nossa equipe resolver com você. 🙏\n\nChama a gente neste número que já te atendem: https://wa.me/${adm}`;
}

async function responder(telefone, texto, env) {
  await sendWhatsAppPresence(telefone, 'composing', env);
  await dormir(entre(900, 1800));
  const r = await sendWhatsAppTextMessage(telefone, texto, env);
  if (!r?.success) console.warn('[atendimentoChip] Resposta não saiu:', r?.error);
  return r;
}

async function passarParaAdm(telefone, env) {
  await responder(telefone, mensagemParaAdm(await numeroAdm(env)), env);
  await pauseAgentForPhone(telefone, env);
  return 'adm';
}

/** "pedido NS-1234-..." ou "(pedido abc123)" — o texto do botão do site traz o código. */
export function referenciaDePedido(texto) {
  const t = String(texto || '');
  return t.match(/\b(NS-[A-Z0-9-]+)\b/i)?.[1] || t.match(/pedido\s*#?\s*([A-Za-z0-9_-]{6,64})/i)?.[1] || '';
}

function textoDoPedido(pedido) {
  const pago = ['PAGAMENTO_APROVADO', 'PAGO'].includes(String(pedido.paymentStatus || ''));
  const links = montarLinksDaMusica(pedido);
  const quem = pedido.honoreeName || 'sua homenagem';
  if (!links.temMusica) return `Achei seu pedido! A música de ${quem} ainda está sendo finalizada no estúdio. 🎵 Assim que ficar pronta eu te aviso por aqui.`;
  if (!pago) return `Achei! A música de ${quem} ficou pronta. 🎧 Gravei 2 versões pra você escolher — ouve aqui:\n${links.linkEntrega}\n\nQualquer coisa que quiser ajustar (letra, ritmo), é só me falar.`;
  const baixar = links.downloads.map((l, i) => `Versão ${i + 1}: ${l}`).join('\n');
  return `Aqui está a música de ${quem}! 🎶\n\n${baixar}\n\nA página completa (com vídeo e mais) fica aqui:\n${links.linkEntrega}\n\n${DICA_NAVEGADOR}`;
}

/**
 * Responde uma mensagem que o cliente mandou para um chip da frota.
 * @returns {Promise<string>} o que foi feito (para log e para o teste).
 */
export async function atenderMensagemNoChip({ telefone, texto }, env = {}) {
  if (!telefone || !String(texto || '').trim()) return 'vazio';
  if (await isAgentPausedForPhone(telefone, env)) return 'pausado';

  const supabase = getSupabaseEdge(env);
  const conversa = await lerConversa(supabase, telefone);

  // "pode gravar" depois de a IA mostrar a letra ajustada: regrava em cima da mesma batida.
  const esperandoGravar = conversa.aguardando === 'gravar_letra'
    && Date.now() - Date.parse(conversa.em || '') < VALIDADE_ESPERA_MS;
  if (esperandoGravar && confirmaGravar(texto)) {
    await gravarConversa(supabase, telefone, {});
    const contexto = await carregarContextoDoCliente(telefone, env);
    if (!contexto?.ok || !contexto.temPedido) return passarParaAdm(telefone, env);
    const nova = await regerarMusica(contexto.pedido, { manterBatida: true }, env);
    if (!nova.ok) return passarParaAdm(telefone, env);
    await responder(telefone, `Mandei pro estúdio! 🎙️ Leva uns 2 a 3 minutinhos.\n\nA versão nova aparece aqui assim que ficar pronta:\n${contexto.resumo.linkEntrega}`, env);
    return 'regravou_letra';
  }

  // Veio pelo botão do site (ou mandou o código): responde sobre AQUELE pedido, mesmo que o número do
  // WhatsApp seja outro, e tira da fila o aviso que ia para o número do pedido.
  const ref = referenciaDePedido(texto);
  if (ref) {
    const pedido = await findOrderByIdOrNumber(ref, env).catch(() => null);
    if (pedido) {
      await responder(telefone, textoDoPedido(pedido), env);
      if (supabase && pedido.customerPhone) {
        for (const item of await avisosNaFila(supabase, { telefone: pedido.customerPhone })) await tirarDaFila(supabase, item.chave);
      }
      return 'mandou_pedido';
    }
  }

  let suporte = { atendido: false };
  try {
    suporte = await tentarAtenderSuporte(telefone, texto, env);
  } catch (err) {
    console.warn('[atendimentoChip] Falha na IA de suporte:', err?.message);
    return passarParaAdm(telefone, env);
  }

  if (suporte.atendido) {
    if (suporte.entregarHumano) return passarParaAdm(telefone, env);
    await responder(telefone, suporte.resposta, env);
    await gravarConversa(supabase, telefone, suporte.aguardando ? { aguardando: suporte.aguardando, em: new Date().toISOString() } : {});
    return 'respondeu';
  }

  // Sem pedido neste número, ou quer uma música nova: manda o caminho do site uma vez; se insistir
  // sem dar para entender, passa para o ADM uma vez; depois disso fica quieto (não vira spam).
  const ultima = Date.parse(conversa.semContextoEm || '');
  const recente = !Number.isNaN(ultima) && Date.now() - ultima < INTERVALO_SEM_CONTEXTO_MS;
  if (!recente) {
    await responder(telefone, `Oi! Pra criar uma música é rapidinho pelo site: ${resolveCriarUrl()}\n\nSe for outra coisa, me conta o que você precisa que eu te ajudo. 🙂`, env);
    await gravarConversa(supabase, telefone, { semContextoEm: new Date().toISOString() });
    return 'mandou_site';
  }
  if (!conversa.admEm) {
    await gravarConversa(supabase, telefone, { ...conversa, admEm: new Date().toISOString() });
    return passarParaAdm(telefone, env);
  }
  return 'silencio';
}
