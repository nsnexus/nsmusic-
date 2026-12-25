// Atendimento automático nos chips da frota (pedido do dono 17/12/2026: "tô perdendo muito tempo
// atendendo cliente"). O cliente escreve para o chip dele e a IA resolve: cadê a música, não consigo
// baixar, vídeo, paguei e não liberou, ajustar letra, trocar ritmo. Ajuste antes de pagar é de graça
// (decisão do dono), dentro do teto de regerações grátis de src/lib/agentTools.js.
//
// O que a IA não resolve vai para o número ADM (o WhatsApp de atendimento do dono): o cliente recebe
// o link wa.me do ADM e a IA fica pausada para ele por 12 h. O dono só entra em última instância.
//
// Quando o dono responde à mão pelo celular do chip, a IA também pausa (tratado no webhook).

import { tentarAtenderSuporte, classificarIntencao } from './agentSuporte.js';
import { carregarContextoDoCliente, regerarMusica, montarLinksDaMusica } from './agentTools.js';
import { findOrderByIdOrNumber, findOrdersByPhone } from './orderLookup.js';
import { avisosNaFila, tirarDaFila, telefoneCanonico, responderMidiaPeloChip, baixarMidiaRecebida, enviarPeloChipId } from './frotaWhatsapp.js';
import { DICA_NAVEGADOR } from './agentSuporte.js';
import { pauseAgentForPhone, isAgentPausedForPhone, resumeAgentForPhone } from './whatsappAgent.js';
import { sendWhatsAppTextMessage, sendWhatsAppPresence, resolveCriarUrl, getEvolutionConfig } from './whatsapp.js';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite.js';
import { getSupabaseEdge } from './supabase-edge.js';
import { dormir, entre, variar } from './humanizar.js';
import { acrescentarAoHistorico, humanizarResposta } from './humanizarResposta.js';
import { numeroDoDono } from './ownerPhone.js';
import { conferirAjustesPendentes } from './ajustePago.js';
import { textoAntesDosAudios, textoDepoisDosAudios } from './avisosVariados.js';
import { enviarEmEtapas } from './envioEmEtapas.js';
import { conferirPagamento } from './agentTools.js';
import { extractReceiptData } from './receiptVerification.js';
import { updateOrder } from './supabaseDb.js';
import { applyPaymentApproval } from './payments.js';
import { opcoesDeAprovacao } from './segundoPlano.js';
import { getPriceForSku } from './pricing.js';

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
  // Manda o "digitando…" sem travar o envio do texto se a Evolution/VPS demorar para responder.
  Promise.resolve(sendWhatsAppPresence(telefone, 'composing', env)).catch(() => {});
  await dormir(entre(400, 700));
  const r = await sendWhatsAppTextMessage(telefone, texto, env);
  if (!r?.success) console.warn('[atendimentoChip] Resposta não saiu:', r?.error);
  return r;
}

/**
 * O que a IA não resolve vai para uma pessoa — NA MESMA conversa (os números de atendimento são os
 * do dono; 21/12/2026). O robô sai da conversa por 12 h e o dono recebe um aviso com o número.
 */
async function passarParaAdm(telefone, env) {
  await responder(telefone, variar([
    'Isso eu vou passar pra uma pessoa da nossa equipe resolver com você. 🙏 Já já te respondem aqui mesmo.',
    'Vou chamar alguém da equipe pra te ajudar com isso, tá? 🙏 Te respondem aqui nesta conversa.',
    'Deixa eu passar isso pra nossa equipe. 🙏 Daqui a pouco uma pessoa te responde por aqui.',
  ]), env);
  await pauseAgentForPhone(telefone, env);
  try {
    await sendWhatsAppTextMessage(numeroDoDono(env), `🙋 Cliente precisa de atendimento\n\nWhatsApp: +${telefoneCanonico(telefone)}\nO robô saiu da conversa por 12 h. Responda pelo número em que ele chamou.`, env);
  } catch (e) {
    console.warn('[atendimentoChip] Aviso ao dono não saiu:', e?.message);
  }
  return 'adm';
}

/** "pedido NS-1234-..." ou "(pedido abc123)" — o texto do botão do site traz o código. */
export function referenciaDePedido(texto) {
  const t = String(texto || '');
  return t.match(/\b(NS-[A-Z0-9-]+)\b/i)?.[1] || t.match(/[?&](?:orderId|orderRef|pedido|id)=([A-Za-z0-9_-]{6,64})/i)?.[1] || t.match(/pedido\s*#?\s*([A-Za-z0-9_-]{6,64})/i)?.[1] || '';
}

function pedidoPago(pedido) {
  return ['PAGAMENTO_APROVADO', 'PAGO'].includes(String(pedido?.paymentStatus || ''));
}

function textoDoPedido(pedido) {
  const pago = pedidoPago(pedido);
  const links = montarLinksDaMusica(pedido);
  const quem = pedido.honoreeName || 'sua homenagem';
  if (!links.temMusica) return `Achei seu pedido! A música de ${quem} ainda está sendo finalizada no estúdio. 🎵 Assim que ficar pronta eu te aviso por aqui.`;
  if (!pago) return `Achei! A música de ${quem} ficou pronta. 🎧 Gravei 2 versões pra você escolher — ouve aqui:\n${links.linkEntrega}\n\nQualquer coisa que quiser ajustar (letra, ritmo), é só me falar.`;
  const baixar = links.downloads.map((l, i) => `Versão ${i + 1}: ${l}`).join('\n');
  return `Aqui está a música de ${quem}! 🎶\n\n${baixar}\n\nA página completa (com vídeo e mais) fica aqui:\n${links.linkEntrega}\n\n${DICA_NAVEGADOR}\n\nSe quiser as músicas em áudio aqui no WhatsApp, é só mandar *áudio*. Pra ver todas as opções, manda *menu*.`;
}

// ---------- Menu de boas-vindas (pedido do dono em 20/12/2026) ----------

const VALIDADE_MENU_MS = 2 * 60 * 60 * 1000;
const SAUDACAO_PURA = /^(oi+|ol[aá]+|opa+|e a[ií]|bom dia|boa tarde|boa noite|tudo bem\??|oi,? tudo bem\??|ol[aá],? tudo bem\??|menu|op[cç][oõ]es|in[ií]cio)[\s!.,?😊🙂]*$/i;
const VIM_DO_SUPORTE = /vim do chat de suporte/i;
const ABERTURAS = ['Aqui é o assistente da NS Music. 🎵', 'Sou o assistente da NS Music e vou te ajudar por aqui. 🎶', 'Bem-vindo(a) à NS Music! 🎵'];

/** Tira a mensagem pronta do botão do site ("Olá! Vim do chat de suporte do site. Pedido NS-…"). */
export function semMensagemDoSite(texto) {
  return String(texto || '')
    .split('\n')
    .filter((linha) => !VIM_DO_SUPORTE.test(linha) && !/^\s*pedido\s+[A-Za-z0-9_-]*\s*$/i.test(linha))
    .join('\n')
    .trim();
}

// ---------- Rajada: o cliente manda várias mensagens seguidas ----------

const ESPERA_RAJADA_MS = 1200;
const PREFIXO_RAJADA = 'frota_rajada_';

/**
 * Cliente costuma mandar 2 ou 3 mensagens seguidas ("Vim do chat…" + "Já fiz o pagamento por pix").
 * Cada uma chega num webhook separado, e antes cada uma recebia uma resposta própria. Aqui cada
 * mensagem grava uma linha, espera 1,2 s e só a ÚLTIMA da leva responde, com o texto de todas juntas.
 * Opção numérica do menu ("1".."6") responde na hora, sem esperar rajada.
 * Uma linha por mensagem (em vez de ler-e-regravar uma lista) para duas mensagens ao mesmo tempo
 * não apagarem uma à outra.
 *
 * @returns {Promise<string|null>} o texto de toda a leva, ou null se outra mensagem mais nova vai
 *   responder por esta.
 */
export async function juntarRajada(supabase, telefone, texto, { espera = ESPERA_RAJADA_MS, aguardar = dormir } = {}) {
  if (!supabase) return texto;
  if (opcaoDoMenu(texto)) return texto;
  const base = `${PREFIXO_RAJADA}${telefoneCanonico(telefone)}_`;
  const minha = `${base}${String(Date.now()).padStart(15, '0')}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    const { error } = await supabase.from('config').insert({ chave: minha, valor: { texto, em: new Date().toISOString() }, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message || 'insert recusado');
  } catch (e) {
    console.warn('[atendimentoChip] Rajada: não deu para anotar a mensagem:', e?.message);
    return texto;
  }
  await aguardar(espera);
  try {
    const { data } = await supabase.from('config').select('chave, valor').like('chave', `${base}%`);
    const linhas = (data || []).sort((a, b) => (a.chave < b.chave ? -1 : 1));
    if (linhas.length && linhas[linhas.length - 1].chave !== minha) return null; // chegou outra depois
    const recentes = linhas.filter((l) => Date.now() - Date.parse(l.valor?.em || '') < 2 * 60 * 1000);
    const chaves = linhas.map((l) => l.chave);
    if (chaves.length) await supabase.from('config').delete().in('chave', chaves);
    const junto = recentes.map((l) => String(l.valor?.texto || '').trim()).filter(Boolean).join('\n');
    return junto || texto;
  } catch (e) {
    console.warn('[atendimentoChip] Rajada: não deu para juntar as mensagens:', e?.message);
    return texto;
  }
}

export function ehSaudacaoOuMenu(texto) {
  return SAUDACAO_PURA.test(String(texto || '').trim());
}

/** "1".."6" sozinho (ou "1️⃣", "opção 2"). */
export function opcaoDoMenu(texto) {
  const m = String(texto || '').trim().match(/^(?:op[cç][aã]o\s*)?([1-6])(?:\uFE0F?\u20E3)?[\s.)!]*$/i);
  return m ? Number(m[1]) : 0;
}

export function textoDoMenu(pedido, nome = '') {
  const primeiro = String(nome || pedido?.customerName || '').trim().split(/\s+/)[0];
  const abertura = ABERTURAS[Math.floor(Math.random() * ABERTURAS.length)];
  const doPedido = pedido ? `\nSeu pedido: *${pedido.orderNumber || pedido.id}*${pedido.honoreeName ? ` (música de ${pedido.honoreeName})` : ''}.` : '';
  return `Oi${primeiro ? `, ${primeiro}` : ''}! 👋 ${abertura}${doPedido}

Como posso te ajudar? Responde com o número:
1️⃣ Receber minhas músicas
2️⃣ Receber os arquivos MP3 para baixar
3️⃣ Vídeo com fotos
4️⃣ Ajustar a letra ou o ritmo
5️⃣ Ajuda com pagamento
6️⃣ Falar com um atendente

Se preferir, é só escrever o que você precisa. 🙂`;
}

/** Faixas de áudio do pedido (URL direta, que a Evolution baixa para mandar como anexo). */
function faixasDoPedido(pedido) {
  const faixas = Array.isArray(pedido?.audioFiles) && pedido.audioFiles.some(Boolean)
    ? pedido.audioFiles.filter(Boolean)
    : [pedido?.audioUrl].filter(Boolean);
  return faixas.slice(0, 2);
}

function nomeDoArquivo(pedido, i) {
  const nome = pedido?.honoreeName ? String(pedido.honoreeName).replace(/[^\p{L}\p{N} _-]/gu, '').trim() : '';
  return `${nome || 'musica'}-versao-${i + 1}.mp3`;
}

/**
 * Manda as músicas como anexo pelo chip: `audio` (toca na conversa) ou `documento` (arquivo MP3).
 * Só com o pedido pago — sem pagamento vai o link da prévia.
 */
async function mandarMusicasComoAnexo(telefone, pedido, tipo, env, { comIntro = true, textoDepois = '' } = {}) {
  if (!pedido) return passarParaAdm(telefone, env);
  if (!pedidoPago(pedido)) {
    await responder(telefone, `As músicas completas são liberadas depois do pagamento. 🎧 Ouve a prévia e libera aqui:\n${montarLinksDaMusica(pedido).linkEntrega}`, env);
    return 'nao_pago';
  }
  const faixas = faixasDoPedido(pedido);
  if (!faixas.length) {
    await responder(telefone, textoDoPedido(pedido), env);
    return 'sem_audio';
  }
  if (comIntro) await responder(telefone, tipo === 'audio' ? 'Te mando as músicas em áudio aqui mesmo. 🎧' : 'Te mando os arquivos MP3 aqui mesmo, é só tocar e salvar. 🎶', env);
  const evoBase = await getEvolutionConfig(env);
  // Uma música por requisição (src/lib/envioEmEtapas.js): as duas juntas passavam dos ~30 s da
  // Cloudflare e só a primeira chegava (21/12/2026). Se uma falhar, vão os links no lugar.
  const etapas = faixas.map((url, i) => ({ tipo, url, fileName: nomeDoArquivo(pedido, i) }));
  if (textoDepois) etapas.push({ tipo: 'texto', texto: textoDepois });
  const r = await enviarEmEtapas(env, telefone, etapas, { evoBase, reserva: textoDoPedido(pedido) });
  if (!r.adiante && !r.enviadas) return 'anexo_falhou';
  return tipo === 'audio' ? 'mandou_audio' : 'mandou_mp3';
}

/** Entrega as músicas do jeito mais fácil: pago → áudios na conversa; não pago → prévia. */
async function entregarMusicas(telefone, pedido, env) {
  if (!pedidoPago(pedido) || !faixasDoPedido(pedido).length) {
    await responder(telefone, textoDoPedido(pedido), env);
    return 'mandou_pedido';
  }
  await responder(telefone, textoAntesDosAudios({ homenageado: pedido.honoreeName }), env);
  await mandarMusicasComoAnexo(telefone, pedido, 'audio', env, {
    comIntro: false,
    textoDepois: textoDepoisDosAudios({ url: montarLinksDaMusica(pedido).linkEntrega, homenageado: pedido.honoreeName, temVideo: Boolean(pedido.hasVideoAccess || pedido.videoAddonPaid) }),
  });
  return 'mandou_pedido';
}

async function mandarVideo(telefone, pedido, env) {
  if (!pedido) return passarParaAdm(telefone, env);
  const link = montarLinksDaMusica(pedido).linkEntrega;
  if (pedido.videoUrl) {
    const evoBase = await getEvolutionConfig(env);
    const r = await responderMidiaPeloChip(env, telefone, { tipo: 'video', url: pedido.videoUrl, fileName: 'video-homenagem.mp4', caption: 'Aqui está o vídeo da sua homenagem! 🎬' }, { evoBase });
    if (r.success) return 'mandou_video';
    await responder(telefone, `Seu vídeo está pronto! 🎬 Assiste e baixa aqui:\n${link}`, env);
    return 'video_link';
  }
  await responder(telefone, `O vídeo com fotos é feito na página do seu pedido: você escolhe as fotos e ele sai na hora, já com a sua música. 🎬📸\n${link}\n\n${DICA_NAVEGADOR}`, env);
  return 'video_pagina';
}

/** Pedido que o cliente informou: código NS-… / id, ou um telefone (o pedido mais recente dele). */
export async function acharPedidoInformado(texto, env) {
  const ref = referenciaDePedido(texto) || String(texto || '').match(/\b(NS-[A-Z0-9-]{6,})\b/i)?.[1] || '';
  if (ref) {
    const p = await findOrderByIdOrNumber(ref, env).catch(() => null);
    if (p) return p;
  }
  const digitos = String(texto || '').replace(/\D/g, '');
  if (digitos.length >= 10 && digitos.length <= 13) {
    const lista = await findOrdersByPhone(digitos, env, 5).catch(() => []);
    if (lista[0]) return lista[0];
  }
  return null;
}

const nomeComparavel = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * O cliente fala de um pedido que NÃO está pago, mas pagou outro do mesmo número para a mesma
 * pessoa (refez o pedido, pagou o combo no segundo): atende pelo pago. Antes o robô respondia
 * "o vídeo fica disponível depois do Pix" para quem tinha pagado música + vídeo (21/12/2026).
 */
export async function preferirPedidoPago(pedido, env) {
  if (!pedido || pedidoPago(pedido) || !pedido.customerPhone) return pedido;
  const lista = await findOrdersByPhone(pedido.customerPhone, env).catch(() => []);
  const pagos = (lista || [])
    .filter((p) => p && p.id !== pedido.id && pedidoPago(p))
    .filter((p) => !pedido.honoreeName || nomeComparavel(p.honoreeName) === nomeComparavel(pedido.honoreeName))
    .sort((a, b) => String(b.paidAt || b.createdAt || '').localeCompare(String(a.paidAt || a.createdAt || '')));
  return pagos[0] || pedido;
}

async function pedidoDaConversa(conversa, telefone, env) {
  if (conversa?.pedidoId) {
    const p = await findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null);
    if (p) return p;
  }
  const contexto = await carregarContextoDoCliente(telefone, env).catch(() => null);
  return contexto?.ok && contexto.temPedido ? preferirPedidoPago(contexto.pedido, env) : null;
}

async function mostrarMenu(telefone, pedido, supabase, env) {
  await responder(telefone, textoDoMenu(pedido), env);
  await gravarConversa(supabase, telefone, { aguardando: 'menu', pedidoId: pedido?.id || '', em: new Date().toISOString() });
  return 'menu';
}

// ---------- Conversa de gente: agradecimento e "ok" (21/12/2026) ----------
// "Obrigado" recebia "Oi, Antônio! Tudo bem? Como posso te ajudar?" — e "Só tô agradecendo pela
// música" recebia de novo a mesma frase. Agradecimento ganha uma resposta calorosa (uma vez só) e
// "ok", "👍", "kkk" não ganham resposta nenhuma — como uma pessoa faria.

const AGRADECIMENTO = /(obrigad[oa]|obg|brigad[oa]|valeu|vlw|gratid[ãa]o|grat[oa]|agrade[cç]|amei|adorei|ficou (linda|lindo|perfeita|top|show|maravilhosa|incr[ií]vel)|que (linda|lindo|perfeita|maravilha)|chorei|emocionei|emocionad[oa]|(me|nos) emocion|deus (te|vos) aben[cç]o|perfeit[oa]|maravilhos[oa]|sensacional)/i;
const SO_CONFIRMACAO = /^(ok+|okay|blz|beleza|t[áa] bom|show|top|joia|j[oó]ia|entendi|kk+|haha+|rs+|ah sim|ata|aham|uhum|👍|👏|🙏|❤️|♥️|😍|🥰|😊|🙂|💜|👌|✅|[\s!.]+)+[\s!.]*$/iu;
const PEDE_ALGO = /(\?|n[ãa]o (consigo|chegou|abre|toca|baixa|recebi)|quero|preciso|como|onde|cad[êe]|ajust|mudar|trocar|errad|problema|ajuda)/i;

export function ehAgradecimento(texto) {
  const t = String(texto || '').trim();
  return AGRADECIMENTO.test(t) && !PEDE_ALGO.test(t);
}

export function ehSoConfirmacao(texto) {
  const t = String(texto || '').trim();
  return Boolean(t) && t.length <= 40 && SO_CONFIRMACAO.test(t);
}

const INSTAGRAM_NSMUSIC = 'instagram.com/_nsmusic';
const SITE_CONVITES = 'convites.nsnexus.com.br';
const SITE_LIVROS = 'corujalulu.com.br';

function classificarOcasiaoAgradecimento(pedido) {
  if (!pedido || typeof pedido !== 'object') return { aniversario: false, crianca: false };
  const texto = [
    pedido.occasion,
    pedido.relationship,
    pedido.story,
    pedido.details,
    pedido.lyrics,
    pedido.honoreeName,
  ].filter(Boolean).join(' ').toLowerCase();

  const aniversario = /\b(anivers[aá]ri\w*|niver|parab[eé]ns|festa|mesvers[aá]ri\w*|casamento|formatura|ch[aá] revel\w*|ch[aá] de beb[eê]|bodas|noivado)\b/i.test(texto);
  const crianca = /\b([1-9]|10|11)\s*aninhos?\b|\b([1-9]|10|11)\s*anos\b|\b(crian[cç]\w*|beb[eê]|nen[eê]m?|infantil|menininha|menininho|mesvers[aá]ri\w*|batizad\w*|escolinha|creche|dia das crian[cç]as|netinh[oa]|sobrinh[oa]|meu pequeno|minha pequena)\b/i.test(texto);
  return { aniversario, crianca };
}

export function respostaAgradecimento(nome = '', homenageado = '', pedido = null) {
  const n = nome ? `, ${nome}` : '';
  const quem = homenageado ? ` de ${homenageado}` : '';
  const base = variar([
    `Imagina${n}! 💜 Fico muito feliz que você gostou da música${quem}. Foi um prazer fazer parte desse presente.`,
    `Eu que agradeço${n}! 🥰 Que bom que a música${quem} te emocionou. Qualquer coisa, é só me chamar aqui.`,
    `Que alegria ler isso${n}! 💜 Espero que ela emocione muito quem vai receber. Tô por aqui se precisar.`,
  ]);
  const segue = `Se ainda não segue a gente no Instagram, chega lá: ${INSTAGRAM_NSMUSIC}`;
  const { aniversario, crianca } = classificarOcasiaoAgradecimento(pedido);
  if (aniversario && crianca) {
    return `${base}\n\n${segue}\n\nAh, e como é aniversário de criança, temos também convites interativos (${SITE_CONVITES}) e livros infantis personalizados (${SITE_LIVROS}) 🦉🎉`;
  }
  if (crianca) {
    return `${base}\n\n${segue}\n\nAh, e como é homenagem pra criança, dá uma olhada nos nossos livros personalizados onde ela vira personagem da história: ${SITE_LIVROS} 🦉💜`;
  }
  if (aniversario) {
    return `${base}\n\n${segue}\n\nAh, e se for ter festa, a gente também faz convites interativos bem legais: ${SITE_CONVITES} 🎉`;
  }
  return `${base}\n\n${segue}`;
}

// ---------- Comprovante do Pix: o único caso que chega ao dono ----------
// Decisão do dono (21/12/2026): o cliente diz que pagou, o banco não mostra nada → o robô pede o
// comprovante, confere de novo com a Efí e, se ainda não achar, manda o comprovante para o dono pelo
// mesmo chip. O dono confere na conta e responde ao robô "liberar NS-…"; o robô libera o pedido
// (applyPaymentApproval) e o cliente recebe as músicas pelo aviso normal de pagamento aprovado.

const VALIDADE_COMPROVANTE_MS = 3 * 24 * 60 * 60 * 1000;
const chavePendente = (pedidoId) => `comprovante_pendente_${pedidoId}`;
const CHAVE_ULTIMO_PENDENTE = 'comprovante_pendente_ultimo';

function ehDono(telefone, env) {
  const dono = telefoneCanonico(numeroDoDono(env));
  return Boolean(dono) && telefoneCanonico(telefone) === dono;
}

/** "liberar NS-…", "pode liberar", "libera" (sem código = o último comprovante que chegou). */
export function comandoLiberar(texto) {
  const t = String(texto || '').trim();
  if (!/^(pode\s+)?(liberar|libera|libere|aprovar|aprova|aprovado|caiu|pagamento caiu|confirmado)\b/i.test(t)) return null;
  const codigo = t.match(/\b(NS-[A-Z0-9-]{4,})\b/i)?.[1] || '';
  return { codigo };
}

async function lerChave(supabase, chave) {
  if (!supabase) return null;
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
    return data?.valor || null;
  } catch {
    return null;
  }
}

function valorEsperado(pedido) {
  const txid = pedido.paymentIntentId;
  const doTxid = txid ? Number(pedido.paymentIntentAmountByTxid?.[txid]) : NaN;
  if (Number.isFinite(doTxid) && doTxid > 0) return doTxid;
  const doSku = pedido.paymentIntentSku ? Number(getPriceForSku(pedido.paymentIntentSku)) : NaN;
  if (Number.isFinite(doSku) && doSku > 0) return doSku;
  return Number(pedido.total) || 9.99;
}

const reais = (v) => `R$ ${Number(v).toFixed(2).replace('.', ',')}`;

/** O dono respondeu "liberar NS-…" no chip. Só libera pedido com comprovante esperando conferência. */
async function atenderDono(texto, env) {
  const cmd = comandoLiberar(texto);
  if (!cmd) return null;
  const supabase = getSupabaseEdge(env);
  let pedido = cmd.codigo ? await findOrderByIdOrNumber(cmd.codigo, env).catch(() => null) : null;
  if (!pedido && !cmd.codigo) {
    const ultimo = await lerChave(supabase, CHAVE_ULTIMO_PENDENTE);
    if (ultimo?.pedidoId) pedido = await findOrderByIdOrNumber(ultimo.pedidoId, env).catch(() => null);
  }
  const dono = numeroDoDono(env);
  if (!pedido) {
    await sendWhatsAppTextMessage(dono, cmd.codigo ? `Não achei o pedido ${cmd.codigo}. 🤔 Confere o código?` : 'Não tem comprovante esperando conferência agora. 🤔', env);
    return 'dono_sem_pedido';
  }
  const codigo = pedido.orderNumber || pedido.id;
  if (pedidoPago(pedido)) {
    await sendWhatsAppTextMessage(dono, `O pedido ${codigo} já estava pago ✅ — o cliente já tem as músicas.`, env);
    return 'dono_ja_pago';
  }
  const pendente = await lerChave(supabase, chavePendente(pedido.id));
  if (!pendente || Date.now() - Date.parse(pendente.em || '') > VALIDADE_COMPROVANTE_MS) {
    await sendWhatsAppTextMessage(dono, `O pedido ${codigo} não tem comprovante esperando conferência, então não liberei. Se quiser liberar mesmo assim, faz pelo painel.`, env);
    return 'dono_sem_comprovante';
  }
  const txid = pedido.paymentIntentId || `manual_${pedido.id}`;
  const r = await applyPaymentApproval(pedido.id, txid, { status: 'approved', transaction_amount: valorEsperado(pedido) }, env, opcoesDeAprovacao());
  if (!r?.applied && r?.reason !== 'already_processed') {
    await sendWhatsAppTextMessage(dono, `Não consegui liberar o pedido ${codigo} (${r?.reason || 'erro'}). Tenta pelo painel?`, env);
    return 'dono_falhou';
  }
  try {
    await updateOrder(pedido.id, { receiptStatus: 'CONFERIDO_PELO_DONO', receiptCheckedAt: new Date().toISOString() }, env);
    await supabase?.from('config').delete().in('chave', [chavePendente(pedido.id)]);
  } catch (e) {
    console.warn('[atendimentoChip] Liberado, mas não deu para limpar o comprovante pendente:', e?.message);
  }
  await sendWhatsAppTextMessage(dono, `✅ Liberado! Pedido ${codigo}${pedido.honoreeName ? ` (música de ${pedido.honoreeName})` : ''}. O cliente já recebe as músicas no WhatsApp.`, env);
  return 'dono_liberou';
}

/** Recebeu o comprovante: confere de novo com o banco; se não achar, manda para o dono conferir. */
async function receberComprovante({ telefone, chipId, dados }, pedido, env) {
  const supabase = getSupabaseEdge(env);
  const conf = await conferirPagamento(pedido, env).catch(() => null);
  if (conf?.estado === 'liberado_agora' || conf?.estado === 'ja_estava_pago') {
    await responder(telefone, 'Confirmei seu pagamento agora! 🎉 Já te mando as músicas aqui.', env);
    await gravarConversa(supabase, telefone, { pedidoId: pedido.id });
    return 'comprovante_banco_confirmou';
  }

  const jaEnviado = await lerChave(supabase, chavePendente(pedido.id));
  if (jaEnviado && Date.now() - Date.parse(jaEnviado.em || '') < 30 * 60 * 1000) {
    await responder(telefone, 'Já recebi seu comprovante e ele tá em conferência. 🙏 Assim que liberar, as músicas chegam aqui.', env);
    return 'comprovante_ja_em_conferencia';
  }

  const evoBase = await getEvolutionConfig(env);
  const midia = await baixarMidiaRecebida(env, chipId, dados, { evoBase });
  let lido = null;
  if (midia) lido = await extractReceiptData(midia.base64, midia.mimetype, env).catch(() => null);

  try {
    await updateOrder(pedido.id, {
      receiptStatus: 'AGUARDANDO_CONFERENCIA',
      receiptE2eId: lido?.e2eId || null,
      receiptValor: typeof lido?.valor === 'number' ? lido.valor : null,
      receiptUploadedAt: new Date().toISOString(),
    }, env);
    const agora = new Date().toISOString();
    await supabase?.from('config').upsert({ chave: chavePendente(pedido.id), valor: { telefone: telefoneCanonico(telefone), chipId, em: agora }, updated_at: agora });
    await supabase?.from('config').upsert({ chave: CHAVE_ULTIMO_PENDENTE, valor: { pedidoId: pedido.id, em: agora }, updated_at: agora });
  } catch (e) {
    console.warn('[atendimentoChip] Não deu para registrar o comprovante:', e?.message);
  }

  const codigo = pedido.orderNumber || pedido.id;
  const linhasLidas = lido
    ? [
      typeof lido.valor === 'number' ? `Valor no comprovante: ${reais(lido.valor)}` : 'Valor no comprovante: não consegui ler',
      lido.recebedor ? `Recebedor: ${lido.recebedor}` : '',
      lido.dataHora ? `Data: ${lido.dataHora}` : '',
    ].filter(Boolean).join('\n')
    : 'Não consegui ler o comprovante — confere pela imagem.';
  const alerta = `💰 *Comprovante pra conferir*\n\nPedido: ${codigo}${pedido.honoreeName ? ` (música de ${pedido.honoreeName})` : ''}\nCliente: ${pedido.customerName || '—'} · +${telefoneCanonico(telefone)}\nValor do pedido: ${reais(valorEsperado(pedido))}\n${linhasLidas}\n\nA Efí ainda não mostra esse pagamento.\n\nSe o dinheiro caiu na conta, responda aqui:\n*liberar ${codigo}*`;

  const dono = numeroDoDono(env);
  let foi = false;
  if (midia) {
    const pdf = midia.mimetype === 'application/pdf';
    const r = await enviarPeloChipId(env, chipId, dono, { midia: { tipo: pdf ? 'documento' : 'imagem', url: midia.base64, mimetype: midia.mimetype, fileName: pdf ? `comprovante-${codigo}.pdf` : `comprovante-${codigo}.jpg` } }, { evoBase });
    foi = r.success;
  }
  const t = await enviarPeloChipId(env, chipId, dono, { texto: alerta }, { evoBase });
  if (!t.success) await sendWhatsAppTextMessage(dono, alerta, env).catch(() => null);

  await responder(telefone, variar([
    'Recebi seu comprovante! 🙏 Vou passar pra conferência agora e assim que confirmar te mando as músicas aqui mesmo.',
    'Comprovante recebido! 🙏 Já tô conferindo aqui e te aviso assim que liberar — as músicas chegam nesta conversa.',
  ]), env);
  await gravarConversa(supabase, telefone, { pedidoId: pedido.id, aguardando: 'conferencia', em: new Date().toISOString() });
  return foi ? 'comprovante_para_o_dono' : 'comprovante_para_o_dono_sem_imagem';
}

// ---------- Ajuste pago (pedido já pago, Pix novo do ajuste) ----------
// 22/12/2026: "Paguei o ajuste e ainda não começou" recebia as músicas, e o comprovante que vinha
// depois era tratado como foto para o vídeo ("Que fotos lindas!").

export const AJUSTE_PAGO = /paguei[^.!?\n]{0,20}ajuste|ajuste[^.!?\n]{0,30}(paguei|foi pago|j[áa] pago)/i;

// Banco e leitura da imagem trocam O por 0 e I por 1.
const normalizarTxid = (t) => String(t || '').toUpperCase().replace(/O/g, '0').replace(/I/g, '1');

function ajusteDoComprovante(pedido, lido) {
  const id = normalizarTxid(lido?.identificador);
  if (!id) return null;
  const aplicados = pedido.ajustesAplicados || pedido.extras?.ajustesAplicados;
  return (Array.isArray(aplicados) ? aplicados : []).find((a) => normalizarTxid(a?.txid) === id) || null;
}

const gravandoAjuste = (pedido) => `Confirmei o pagamento do ajuste! 🎉 A versão nova está sendo gravada, leva uns 5 minutinhos. Ela aparece aqui:\n${montarLinksDaMusica(pedido).linkEntrega}`;

/** O cliente diz que pagou o ajuste: confere no banco antes de responder. */
async function atenderAjustePago(telefone, pedido, env) {
  const supabase = getSupabaseEdge(env);
  const conf = await conferirAjustesPendentes(pedido, env).catch(() => ({ pagos: [], pendentes: [], erro: true }));
  if (conf.pagos.length) {
    await responder(telefone, gravandoAjuste(pedido), env);
    await gravarConversa(supabase, telefone, { pedidoId: pedido.id });
    return 'ajuste_confirmado';
  }
  await responder(telefone, conf.pendentes.length
    ? 'Conferi agora no banco e o pagamento desse ajuste ainda não apareceu. 😕 Me manda o *comprovante* aqui que eu confiro.'
    : 'Vou conferir esse ajuste pra você. 🙏 Me manda o *comprovante* aqui?', env);
  await gravarConversa(supabase, telefone, { pedidoId: pedido.id, aguardando: 'comprovante_ajuste', em: new Date().toISOString() });
  return 'ajuste_pediu_comprovante';
}

/** Comprovante de um pedido que já está pago: ajuste confirmado, ajuste antigo, ou o dono confere. */
async function receberComprovanteDePago({ telefone, chipId, midia, lido, conversa }, pedido, env, evoBase) {
  const supabase = getSupabaseEdge(env);
  const link = montarLinksDaMusica(pedido).linkEntrega;
  const conf = await conferirAjustesPendentes(pedido, env).catch(() => ({ pagos: [], pendentes: [], erro: true }));
  if (conf.pagos.length) {
    await responder(telefone, gravandoAjuste(pedido), env);
    return 'ajuste_confirmado';
  }

  const antigo = ajusteDoComprovante(pedido, lido);
  if (antigo?.ok) {
    await responder(telefone, `Esse comprovante é do ajuste que já foi confirmado, e a versão nova já está na sua página: 🎶\n${link}${conf.pendentes.length ? '\n\nO Pix da *nova* mudança ainda não apareceu aqui. Se você já pagou esse também, me manda o comprovante dele.' : ''}`, env);
    await gravarConversa(supabase, telefone, { pedidoId: pedido.id, aguardando: 'comprovante_ajuste', em: new Date().toISOString() });
    return 'ajuste_comprovante_antigo';
  }

  if (!conf.pendentes.length && conversa?.aguardando !== 'comprovante_ajuste') {
    await responder(telefone, `Recebi o comprovante! O pagamento da sua música já está confirmado ✅\n${link}\n\nSe for de outra coisa (vídeo, ajuste), me conta que eu vejo.`, env);
    return 'comprovante_ja_pago';
  }

  const codigo = pedido.orderNumber || pedido.id;
  const chave = `comprovante_ajuste_${pedido.id}`;
  const jaEnviado = await lerChave(supabase, chave);
  if (jaEnviado && Date.now() - Date.parse(jaEnviado.em || '') < 30 * 60 * 1000) {
    await responder(telefone, 'Já recebi seu comprovante e ele tá em conferência. 🙏', env);
    return 'comprovante_ja_em_conferencia';
  }
  const agora = new Date().toISOString();
  await supabase?.from('config').upsert({ chave, valor: { em: agora }, updated_at: agora });

  const dono = numeroDoDono(env);
  const alerta = `💰 *Comprovante de AJUSTE pra conferir*\n\nPedido: ${codigo}\nCliente: ${pedido.customerName || '—'} · +${telefoneCanonico(telefone)}\n${typeof lido?.valor === 'number' ? `Valor no comprovante: ${reais(lido.valor)}\n` : ''}\nA Efí não mostra pagamento de ajuste em aberto. Se o dinheiro caiu, faça o ajuste pelo painel.`;
  const pdf = midia.mimetype === 'application/pdf';
  await enviarPeloChipId(env, chipId, dono, { midia: { tipo: pdf ? 'documento' : 'imagem', url: midia.base64, mimetype: midia.mimetype, fileName: pdf ? `comprovante-${codigo}.pdf` : `comprovante-${codigo}.jpg` } }, { evoBase });
  const t = await enviarPeloChipId(env, chipId, dono, { texto: alerta }, { evoBase });
  if (!t.success) await sendWhatsAppTextMessage(dono, alerta, env).catch(() => null);
  await responder(telefone, 'Recebi seu comprovante! 🙏 O banco ainda não mostrou esse pagamento, então passei pra conferência.', env);
  return 'ajuste_comprovante_para_o_dono';
}

/**
 * Responde uma mensagem que o cliente mandou para um chip da frota.
 * @returns {Promise<string>} o que foi feito (para log e para o teste).
 */
export async function atenderMensagemNoChip({ telefone, texto }, env = {}) {
  if (!telefone || !String(texto || '').trim()) return 'vazio';
  if (ehDono(telefone, env)) {
    const r = await atenderDono(texto, env);
    if (r) return r;
  }
  if (await isAgentPausedForPhone(telefone, env)) {
    // O botão "Receber minha música" do site (com o código do pedido) é um pedido novo e claro:
    // responde mesmo com o robô pausado para este cliente, e religa o robô.
    const doBotao = /quero receber minha m[uú]sica/i.test(String(texto)) && referenciaDePedido(texto);
    if (!doBotao) return 'pausado';
    await resumeAgentForPhone(telefone, env);
  }

  const supabase = getSupabaseEdge(env);
  const conversa = await lerConversa(supabase, telefone);
  if (conversa.pedidoId) {
    const atual = await findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null);
    const melhor = await preferirPedidoPago(atual, env);
    if (melhor && atual && melhor.id !== atual.id) {
      conversa.pedidoId = melhor.id;
      await gravarConversa(supabase, telefone, { ...conversa });
    }
  }

  // "pode gravar" depois de a IA mostrar a letra ajustada: regrava em cima da mesma batida.
  const esperandoGravar = conversa.aguardando === 'gravar_letra'
    && Date.now() - Date.parse(conversa.em || '') < VALIDADE_ESPERA_MS;
  if (esperandoGravar && confirmaGravar(texto)) {
    const pedidoIdAlvo = conversa.pedidoId || '';
    const pedidoDoCliente = conversa.pedidoDoCliente || null;
    await gravarConversa(supabase, telefone, {
      ...(pedidoIdAlvo ? { pedidoId: pedidoIdAlvo } : {}),
      historico: acrescentarAoHistorico(conversa.historico, 'cliente', texto),
    });
    const contexto = await carregarContextoDoCliente(telefone, env, { pedidoId: pedidoIdAlvo });
    if (!contexto?.ok || !contexto.temPedido) return passarParaAdm(telefone, env);
    const nova = await regerarMusica(contexto.pedido, { manterBatida: true, registro: { tipo: 'letra', pedido: pedidoDoCliente } }, env);
    if (!nova.ok) return passarParaAdm(telefone, env);
    const respGravar = variar([
      `Mandei pro estúdio! 🎙️ Leva uns 2 a 3 minutinhos.\n\nA versão nova aparece aqui assim que ficar pronta:\n${contexto.resumo.linkEntrega}`,
      `Fechado, já foi pro estúdio! 🎙️ Em uns 2 ou 3 minutos ela fica pronta aqui:\n${contexto.resumo.linkEntrega}`,
    ]);
    await responder(telefone, respGravar, env);
    await gravarConversa(supabase, telefone, {
      pedidoId: contexto.pedido.id,
      historico: acrescentarAoHistorico(acrescentarAoHistorico(conversa.historico, 'cliente', texto), 'atendente', respGravar),
    });
    return 'regravou_letra';
  }

  // Estava esperando o cliente dizer qual é o pedido (código NS-… ou o telefone usado no site).
  if (conversa.aguardando === 'pedido' && Date.now() - Date.parse(conversa.em || '') < VALIDADE_ESPERA_MS) {
    const achado = await acharPedidoInformado(texto, env);
    if (achado) {
      await gravarConversa(supabase, telefone, { pedidoId: achado.id });
      const pendente = String(conversa.pendente || '').trim();
      await responder(telefone, `Achei! ✅ Pedido *${achado.orderNumber || achado.id}*${achado.honoreeName ? `, música de ${achado.honoreeName}` : ''}.`, env);
      // Retoma o que ele tinha pedido ("não consegui baixar"), agora com o pedido certo.
      if (/^[1-6]$/.test(pendente)) {
        await gravarConversa(supabase, telefone, { pedidoId: achado.id, aguardando: 'menu', em: new Date().toISOString() });
        return atenderMensagemNoChip({ telefone, texto: pendente }, env);
      }
      if (pendente && !ehSaudacaoOuMenu(pendente)) return atenderMensagemNoChip({ telefone, texto: pendente }, env);
      return mostrarMenu(telefone, achado, supabase, env);
    }
  }

  // "Paguei o ajuste e ainda não começou" (botão do chat de suporte ou escrito).
  if (AJUSTE_PAGO.test(texto)) {
    const ref = referenciaDePedido(texto);
    const pedido = (ref ? await findOrderByIdOrNumber(ref, env).catch(() => null) : null)
      || await pedidoDaConversa(conversa, telefone, env);
    if (pedido && pedidoPago(pedido)) return atenderAjustePago(telefone, pedido, env);
  }

  // Veio do botão "Falar com atendente" do chat do site. Só a mensagem pronta: mostra o menu sobre
  // AQUELE pedido. Se o cliente já escreveu o que precisa junto ("Já fiz o pagamento por pix"),
  // responde isso direto, sobre aquele pedido — antes ele recebia o menu e depois um "Tudo bem? Como
  // posso te ajudar?" que ignorava o que ele disse (21/12/2026).
  if (VIM_DO_SUPORTE.test(texto)) {
    const ref = referenciaDePedido(texto);
    const pedido = await preferirPedidoPago((ref ? await findOrderByIdOrNumber(ref, env).catch(() => null) : null)
      || await pedidoDaConversa(conversa, telefone, env), env);
    const resto = semMensagemDoSite(texto);
    if (!resto || ehSaudacaoOuMenu(resto)) return mostrarMenu(telefone, pedido, supabase, env);
    if (pedido) {
      conversa.pedidoId = pedido.id;
      await gravarConversa(supabase, telefone, { pedidoId: pedido.id });
    }
    texto = resto;
  }

  // Escolheu uma opção do menu.
  const menuAberto = conversa.aguardando === 'menu' && Date.now() - Date.parse(conversa.em || '') < VALIDADE_MENU_MS;
  const opcao = menuAberto ? opcaoDoMenu(texto) : 0;
  if (opcao) {
    const pedido = await pedidoDaConversa(conversa, telefone, env);
    if (opcao === 6) return passarParaAdm(telefone, env);
    if (!pedido) {
      await responder(telefone, 'Não achei seu pedido por este número de WhatsApp. 🤔 Me manda o *código do pedido* (começa com NS-) ou o *número de WhatsApp* que você usou no site, que eu procuro aqui.', env);
      await gravarConversa(supabase, telefone, { aguardando: 'pedido', pendente: String(opcao), tentativasPedido: 1, em: new Date().toISOString() });
      return 'sem_pedido';
    }
    if (opcao === 1) return entregarMusicas(telefone, pedido, env);
    if (opcao === 2) return mandarMusicasComoAnexo(telefone, pedido, 'documento', env);
    if (opcao === 3) return mandarVideo(telefone, pedido, env);
    if (opcao === 4) {
      await gravarConversa(supabase, telefone, { pedidoId: pedido.id });
      await responder(telefone, 'Me conta o que você quer mudar na letra, ou qual ritmo prefere (ex.: sertanejo, pagode, gospel, forró), que eu já preparo pra você. ✍️', env);
      return 'pediu_ajuste';
    }
    if (opcao === 5) texto = 'paguei e não liberou';
  }

  // "ok", "👍", "kkk": não precisa de resposta.
  if (!opcao && !conversa.aguardando && ehSoConfirmacao(texto)) return 'silencio_ok';
  // "Obrigado", "amei a música": resposta calorosa, uma vez só por conversa (6 h).
  if (!opcao && ehAgradecimento(texto)) {
    if (conversa.agradeceuEm && Date.now() - Date.parse(conversa.agradeceuEm) < INTERVALO_SEM_CONTEXTO_MS) return 'silencio_agradeceu';
    const pedido = await pedidoDaConversa(conversa, telefone, env);
    const nome = String(pedido?.customerName || '').trim().split(/\s+/)[0];
    await responder(telefone, respostaAgradecimento(nome, pedido?.honoreeName || '', pedido), env);
    await gravarConversa(supabase, telefone, { ...conversa, aguardando: undefined, agradeceuEm: new Date().toISOString() });
    return 'agradeceu';
  }

  // "oi", "boa tarde", "menu": mostra as opções.
  if (!opcao && ehSaudacaoOuMenu(texto)) return mostrarMenu(telefone, await pedidoDaConversa(conversa, telefone, env), supabase, env);

  // Pediu as músicas em áudio / MP3 ou o vídeo com as próprias palavras.
  if (!opcao) {
    const t = String(texto).toLowerCase();
    // \b não funciona com letra acentuada ("áudio"); por isso as bordas são feitas com \p{L}.
    const palavra = (re) => new RegExp(`(?:^|[^\\p{L}\\d])(?:${re})(?![\\p{L}\\d])`, 'u').test(t);
    const querAudio = palavra('[áa]udios?') && !/n[ãa]o (consigo|d[áa]|t[áa]) (ouvir|tocar|escutar)/u.test(t);
    const querMp3 = palavra('mp3|arquivos?');
    const querVideo = palavra('v[ií]deo') && palavra('manda|envia|mandar|enviar|quero|cad[êe]');
    if (querAudio || querMp3 || querVideo) {
      const pedido = await pedidoDaConversa(conversa, telefone, env);
      if (pedido) {
        if (querVideo) return mandarVideo(telefone, pedido, env);
        return mandarMusicasComoAnexo(telefone, pedido, querMp3 && !querAudio ? 'documento' : 'audio', env);
      }
    }
  }

  // Veio pelo botão do site (ou mandou o código): responde sobre AQUELE pedido, mesmo que o número do
  // WhatsApp seja outro, e tira da fila o aviso que ia para o número do pedido.
  const ref = referenciaDePedido(texto);
  if (ref) {
    const pedido = await preferirPedidoPago(await findOrderByIdOrNumber(ref, env).catch(() => null), env);
    if (pedido) {
      await gravarConversa(supabase, telefone, { pedidoId: pedido.id });
      await entregarMusicas(telefone, pedido, env);
      // "Quero receber minha música" + "meu vídeo também" na mesma leva: manda o vídeo junto.
      if (pedidoPago(pedido) && /v[ií]deo/i.test(texto)) await mandarVideo(telefone, pedido, env);
      if (supabase && pedido.customerPhone) {
        for (const item of await avisosNaFila(supabase, { telefone: pedido.customerPhone })) await tirarDaFila(supabase, item.chave);
      }
      return 'mandou_pedido';
    }
  }

  const historicoComCliente = acrescentarAoHistorico(conversa.historico, 'cliente', texto);
  let suporte = { atendido: false };
  try {
    suporte = await tentarAtenderSuporte(telefone, texto, env, {
      pedidoId: conversa.pedidoId || '',
      canal: 'chip',
      historico: conversa.historico || [],
    });
  } catch (err) {
    console.warn('[atendimentoChip] Falha na IA de suporte:', err?.message);
    return passarParaAdm(telefone, env);
  }

  if (suporte.atendido) {
    if (suporte.entregarHumano) return passarParaAdm(telefone, env);
    if (suporte.pedirComprovante) {
      await responder(telefone, suporte.resposta, env);
      await gravarConversa(supabase, telefone, {
        pedidoId: suporte.pedidoId || conversa.pedidoId || '',
        aguardando: 'comprovante',
        em: new Date().toISOString(),
        historico: acrescentarAoHistorico(historicoComCliente, 'atendente', suporte.resposta),
      });
      return 'pediu_comprovante';
    }
    // "Tudo bem? Como posso te ajudar?" não se repete: a segunda vez em 2 h fica sem resposta
    // (o dono vê a conversa no celular do chip).
    if (suporte.generico) {
      if (conversa.genericoEm && Date.now() - Date.parse(conversa.genericoEm) < VALIDADE_ESPERA_MS) return 'silencio_generico';
      await responder(telefone, suporte.resposta, env);
      await gravarConversa(supabase, telefone, {
        ...conversa,
        genericoEm: new Date().toISOString(),
        historico: acrescentarAoHistorico(historicoComCliente, 'atendente', suporte.resposta),
      });
      return 'respondeu_generico';
    }
    if (suporte.pedidoId && suporte.pedidoId !== conversa.pedidoId) {
      conversa.pedidoId = suporte.pedidoId;
      await gravarConversa(supabase, telefone, { pedidoId: suporte.pedidoId, historico: historicoComCliente });
    }
    const pedidoAnexo = suporte.anexarMusicas ? await pedidoDaConversa(conversa, telefone, env) : null;
    let textoEnviado = suporte.resposta;
    if (pedidoAnexo) {
      const emAudio = suporte.anexarMusicas === 'audio';
      textoEnviado = emAudio ? (suporte.respostaAntesDosAudios || textoAntesDosAudios({ homenageado: pedidoAnexo.honoreeName })) : (suporte.respostaComAnexo || suporte.resposta);
      await responder(telefone, textoEnviado, env);
      const r = await mandarMusicasComoAnexo(telefone, pedidoAnexo, suporte.anexarMusicas, env, {
        comIntro: false,
        textoDepois: emAudio ? textoDepoisDosAudios({ url: montarLinksDaMusica(pedidoAnexo).linkEntrega, homenageado: pedidoAnexo.honoreeName, temVideo: Boolean(pedidoAnexo.hasVideoAccess || pedidoAnexo.videoAddonPaid) }) : '',
      });
      if (r === 'anexo_falhou') console.warn('[atendimentoChip] Anexo falhou; os links foram no lugar.');
    } else {
      await responder(telefone, suporte.resposta, env);
    }
    const manter = {
      ...(conversa.pedidoId ? { pedidoId: conversa.pedidoId } : {}),
      historico: acrescentarAoHistorico(historicoComCliente, 'atendente', textoEnviado),
    };
    await gravarConversa(supabase, telefone, suporte.aguardando ? { ...manter, aguardando: suporte.aguardando, em: new Date().toISOString(), ...(suporte.pedidoDoCliente ? { pedidoDoCliente: suporte.pedidoDoCliente } : {}) } : manter);
    return 'respondeu';
  }

  // Sem pedido neste número. Quem quer música nova vai para o site; quem fala de um pedido (não
  // baixou, pagou, quer ajustar) quase sempre fez o pedido com OUTRO número — então pergunta qual é
  // o pedido em vez de mandar criar música (o que irritava o cliente, 20/12/2026).
  const { intencao } = await classificarIntencao(texto, null, env).catch(() => ({ intencao: 'OUTRO' }));
  if (intencao === 'NOVO_PEDIDO') {
    await responder(telefone, `Que legal! 🎶 Você cria a sua música rapidinho por aqui: ${resolveCriarUrl()}\n\nÉ só contar a história, escolher o estilo e em uns 3 minutinhos ela fica pronta. Se travar em alguma parte, me chama.`, env);
    await gravarConversa(supabase, telefone, { semContextoEm: new Date().toISOString() });
    return 'mandou_site';
  }
  const tentativas = Number(conversa.tentativasPedido) || 0;
  if (tentativas < 2) {
    const padraoPedido = tentativas === 0
      ? 'Poxa, vamos resolver isso! 🙏 Só não achei seu pedido por este número de WhatsApp — às vezes ele foi feito com outro número.\n\nMe manda o *código do pedido* (começa com NS-, vem na mensagem do Pix ou da confirmação) ou o *número de WhatsApp* que você usou no pedido, que eu já procuro aqui.'
      : 'Ainda não consegui achar. 😕 Confere o código do pedido (começa com NS-) ou o número de telefone que você colocou no site e me manda aqui?';
    const msgPedido = await humanizarResposta({
      mensagemCliente: texto,
      objetivo: 'Você ainda não achou o pedido pelo número de WhatsApp atual. Acolha o cliente e peça o código do pedido (começa com NS-) ou o número de WhatsApp usado no site.',
      historico: conversa.historico || [],
      fallback: padraoPedido,
      env,
    });
    await responder(telefone, msgPedido, env);
    await gravarConversa(supabase, telefone, {
      aguardando: 'pedido',
      pendente: texto,
      tentativasPedido: tentativas + 1,
      em: new Date().toISOString(),
      historico: acrescentarAoHistorico(historicoComCliente, 'atendente', msgPedido),
    });
    return 'perguntou_pedido';
  }
  if (!conversa.admEm) {
    await gravarConversa(supabase, telefone, { ...conversa, admEm: new Date().toISOString() });
    return passarParaAdm(telefone, env);
  }
  return 'silencio';
}

/**
 * Cliente mandou foto(s) sem legenda. Vem uma mensagem por foto, então responde UMA vez por leva
 * (antes saía um "Oi, tudo bem?" por foto — 20/12/2026). Pedido pago: as fotos são para o vídeo;
 * sem pagamento: quase sempre é o comprovante do Pix.
 */
export async function atenderFotoNoChip({ telefone, chipId = '', dados = null }, env = {}) {
  if (!telefone) return 'vazio';
  if (await isAgentPausedForPhone(telefone, env)) return 'pausado';
  const supabase = getSupabaseEdge(env);
  if (supabase) {
    // Trava por leva (janela de 3 min): só a primeira foto da leva consegue gravar a chave.
    const prefixo = `frota_fotos_${telefoneCanonico(telefone)}_`;
    const chave = `${prefixo}${Math.floor(Date.now() / (3 * 60 * 1000))}`;
    const { error } = await supabase.from('config').insert({ chave, valor: { em: new Date().toISOString() }, updated_at: new Date().toISOString() });
    if (error) return 'fotos_ja_respondidas';
    // Limpa travas antigas desse mesmo número para não acumular linhas na tabela config.
    const tabelaConfig = supabase.from('config');
    if (typeof tabelaConfig.delete === 'function') {
      Promise.resolve(tabelaConfig.delete().like('chave', `${prefixo}%`).neq('chave', chave)).catch(() => {});
    }
  }
  // Espera a leva terminar de chegar antes de responder.
  await dormir(entre(2000, 3000));
  const conversa = await lerConversa(supabase, telefone);
  const pedido = await pedidoDaConversa(conversa, telefone, env);
  if (!pedido) return atenderMensagemNoChip({ telefone, texto: 'enviei o comprovante, já paguei' }, env);
  // Pedido sem pagamento: é o comprovante do Pix.
  if (!pedidoPago(pedido)) return receberComprovante({ telefone, chipId, dados }, pedido, env);
  // Pedido pago: antes de tratar como foto do vídeo, vê se é um comprovante (ajuste, por exemplo).
  const evoBase = await getEvolutionConfig(env);
  const midia = await baixarMidiaRecebida(env, chipId, dados, { evoBase }).catch(() => null);
  const lido = midia ? await extractReceiptData(midia.base64, midia.mimetype, env).catch(() => null) : null;
  if (lido && (typeof lido.valor === 'number' || lido.e2eId || lido.identificador)) {
    return receberComprovanteDePago({ telefone, chipId, midia, lido, conversa }, pedido, env, evoBase);
  }
  // Esperando o comprovante do ajuste e a imagem não abriu: não responde como se fosse foto.
  if (!lido && conversa?.aguardando === 'comprovante_ajuste') {
    await responder(telefone, 'Não consegui abrir o comprovante. 😕 Me manda ele de novo?', env);
    return 'ajuste_comprovante_ilegivel';
  }
  const link = montarLinksDaMusica(pedido).linkEntrega;
  const liberado = Boolean(pedido.hasVideoAccess || pedido.videoAddonPaid);
  await responder(telefone, liberado
    ? `Recebi suas fotos! 📸😍 Ainda não consigo montar o vídeo por aqui no WhatsApp, mas na página do pedido é rapidinho: toca em *Vídeo*, escolhe essas mesmas fotos e ele sai na hora, já com a música.\n${link}\n\n${DICA_NAVEGADOR}`
    : `Que fotos lindas! 📸😍 Pra virar vídeo com a música (perfeito pro Status e pro Reels), é na página do pedido: toca em *Vídeo* e escolhe as fotos.\n${link}\n\n${DICA_NAVEGADOR}`, env);
  return 'fotos_video';
}
