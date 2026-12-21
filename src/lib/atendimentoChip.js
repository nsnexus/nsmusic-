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
import { avisosNaFila, tirarDaFila, telefoneCanonico, responderMidiaPeloChip } from './frotaWhatsapp.js';
import { DICA_NAVEGADOR } from './agentSuporte.js';
import { pauseAgentForPhone, isAgentPausedForPhone, resumeAgentForPhone } from './whatsappAgent.js';
import { sendWhatsAppTextMessage, sendWhatsAppPresence, resolveCriarUrl, getEvolutionConfig } from './whatsapp.js';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite.js';
import { getSupabaseEdge } from './supabase-edge.js';
import { dormir, entre, variar } from './humanizar.js';
import { numeroDoDono } from './ownerPhone.js';
import { textoAntesDosAudios, textoDepoisDosAudios } from './avisosVariados.js';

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
  // Pessoa de verdade lê, pensa e digita: espera uns segundos antes de responder (o dono achou as
  // respostas rápidas demais em 20/12/2026). O "digitando…" aparece durante a espera.
  // No máximo ~6 s por mensagem: o trabalho roda em segundo plano no Cloudflare, que corta depois de
  // uns 30 s — e a entrega das músicas manda texto + 2 áudios + fechamento.
  // 21/12/2026: com ~6 s por mensagem o dono achou lento ("demorando pra porra"). Agora fica entre
  // ~1,5 s e ~3 s — ainda com "digitando…", mas sem fazer o cliente esperar.
  await dormir(entre(300, 700));
  await sendWhatsAppPresence(telefone, 'composing', env);
  await dormir(entre(900, 1400) + Math.min(String(texto || '').length * 6, 900));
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
  return t.match(/\b(NS-[A-Z0-9-]+)\b/i)?.[1] || t.match(/pedido\s*#?\s*([A-Za-z0-9_-]{6,64})/i)?.[1] || '';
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

const ESPERA_RAJADA_MS = 3000;
const PREFIXO_RAJADA = 'frota_rajada_';

/**
 * Cliente costuma mandar 2 ou 3 mensagens seguidas ("Vim do chat…" + "Já fiz o pagamento por pix").
 * Cada uma chega num webhook separado, e antes cada uma recebia uma resposta própria. Aqui cada
 * mensagem grava uma linha, espera 3 s e só a ÚLTIMA da leva responde, com o texto de todas juntas.
 * Uma linha por mensagem (em vez de ler-e-regravar uma lista) para duas mensagens ao mesmo tempo
 * não apagarem uma à outra.
 *
 * @returns {Promise<string|null>} o texto de toda a leva, ou null se outra mensagem mais nova vai
 *   responder por esta.
 */
export async function juntarRajada(supabase, telefone, texto, { espera = ESPERA_RAJADA_MS, aguardar = dormir } = {}) {
  if (!supabase) return texto;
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
async function mandarMusicasComoAnexo(telefone, pedido, tipo, env, { comIntro = true } = {}) {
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
  let enviados = 0;
  for (let i = 0; i < faixas.length; i++) {
    const r = await responderMidiaPeloChip(env, telefone, { tipo, url: faixas[i], fileName: nomeDoArquivo(pedido, i) }, { evoBase });
    if (r.success) enviados += 1;
    else console.warn('[atendimentoChip] Anexo não saiu:', r.error);
  }
  if (!enviados) {
    // Anexo falhou (arquivo grande, chip instável): manda os links, que sempre funcionam.
    await responder(telefone, textoDoPedido(pedido), env);
    return 'anexo_falhou';
  }
  return tipo === 'audio' ? 'mandou_audio' : 'mandou_mp3';
}

/** Entrega as músicas do jeito mais fácil: pago → arquivos MP3 na conversa; não pago → prévia. */
async function entregarMusicas(telefone, pedido, env) {
  if (!pedidoPago(pedido) || !faixasDoPedido(pedido).length) {
    await responder(telefone, textoDoPedido(pedido), env);
    return 'mandou_pedido';
  }
  await responder(telefone, textoAntesDosAudios({ homenageado: pedido.honoreeName }), env);
  const r = await mandarMusicasComoAnexo(telefone, pedido, 'audio', env, { comIntro: false });
  // Se os áudios falharam, mandarMusicasComoAnexo já mandou os links com a página do pedido.
  if (r !== 'anexo_falhou') await responder(telefone, textoDepoisDosAudios({ url: montarLinksDaMusica(pedido).linkEntrega, homenageado: pedido.honoreeName }), env);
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

async function pedidoDaConversa(conversa, telefone, env) {
  if (conversa?.pedidoId) {
    const p = await findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null);
    if (p) return p;
  }
  const contexto = await carregarContextoDoCliente(telefone, env).catch(() => null);
  return contexto?.ok && contexto.temPedido ? contexto.pedido : null;
}

async function mostrarMenu(telefone, pedido, supabase, env) {
  await responder(telefone, textoDoMenu(pedido), env);
  await gravarConversa(supabase, telefone, { aguardando: 'menu', pedidoId: pedido?.id || '', em: new Date().toISOString() });
  return 'menu';
}

/**
 * Responde uma mensagem que o cliente mandou para um chip da frota.
 * @returns {Promise<string>} o que foi feito (para log e para o teste).
 */
export async function atenderMensagemNoChip({ telefone, texto }, env = {}) {
  if (!telefone || !String(texto || '').trim()) return 'vazio';
  if (await isAgentPausedForPhone(telefone, env)) {
    // O botão "Receber minha música" do site (com o código do pedido) é um pedido novo e claro:
    // responde mesmo com o robô pausado para este cliente, e religa o robô.
    const doBotao = /quero receber minha m[uú]sica/i.test(String(texto)) && referenciaDePedido(texto);
    if (!doBotao) return 'pausado';
    await resumeAgentForPhone(telefone, env);
  }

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

  // Veio do botão "Falar com atendente" do chat do site. Só a mensagem pronta: mostra o menu sobre
  // AQUELE pedido. Se o cliente já escreveu o que precisa junto ("Já fiz o pagamento por pix"),
  // responde isso direto, sobre aquele pedido — antes ele recebia o menu e depois um "Tudo bem? Como
  // posso te ajudar?" que ignorava o que ele disse (21/12/2026).
  if (VIM_DO_SUPORTE.test(texto)) {
    const ref = referenciaDePedido(texto);
    const pedido = (ref ? await findOrderByIdOrNumber(ref, env).catch(() => null) : null)
      || await pedidoDaConversa(conversa, telefone, env);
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
    const pedido = await findOrderByIdOrNumber(ref, env).catch(() => null);
    if (pedido) {
      await gravarConversa(supabase, telefone, { pedidoId: pedido.id });
      await entregarMusicas(telefone, pedido, env);
      if (supabase && pedido.customerPhone) {
        for (const item of await avisosNaFila(supabase, { telefone: pedido.customerPhone })) await tirarDaFila(supabase, item.chave);
      }
      return 'mandou_pedido';
    }
  }

  let suporte = { atendido: false };
  try {
    suporte = await tentarAtenderSuporte(telefone, texto, env, { pedidoId: conversa.pedidoId || '' });
  } catch (err) {
    console.warn('[atendimentoChip] Falha na IA de suporte:', err?.message);
    return passarParaAdm(telefone, env);
  }

  if (suporte.atendido) {
    if (suporte.entregarHumano) return passarParaAdm(telefone, env);
    const pedidoAnexo = suporte.anexarMusicas ? await pedidoDaConversa(conversa, telefone, env) : null;
    if (pedidoAnexo) {
      const emAudio = suporte.anexarMusicas === 'audio';
      await responder(telefone, emAudio ? textoAntesDosAudios({ homenageado: pedidoAnexo.honoreeName }) : (suporte.respostaComAnexo || suporte.resposta), env);
      const r = await mandarMusicasComoAnexo(telefone, pedidoAnexo, suporte.anexarMusicas, env, { comIntro: false });
      if (r === 'anexo_falhou') console.warn('[atendimentoChip] Anexo falhou; os links foram no lugar.');
      else if (emAudio) await responder(telefone, textoDepoisDosAudios({ url: montarLinksDaMusica(pedidoAnexo).linkEntrega, homenageado: pedidoAnexo.honoreeName }), env);
    } else {
      await responder(telefone, suporte.resposta, env);
    }
    const manter = conversa.pedidoId ? { pedidoId: conversa.pedidoId } : {};
    await gravarConversa(supabase, telefone, suporte.aguardando ? { ...manter, aguardando: suporte.aguardando, em: new Date().toISOString() } : manter);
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
    await responder(telefone, tentativas === 0
      ? 'Poxa, vamos resolver isso! 🙏 Só não achei seu pedido por este número de WhatsApp — às vezes ele foi feito com outro número.\n\nMe manda o *código do pedido* (começa com NS-, vem na mensagem do Pix ou da confirmação) ou o *número de WhatsApp* que você usou no pedido, que eu já procuro aqui.'
      : 'Ainda não consegui achar. 😕 Confere o código do pedido (começa com NS-) ou o número de telefone que você colocou no site e me manda aqui?', env);
    await gravarConversa(supabase, telefone, { aguardando: 'pedido', pendente: texto, tentativasPedido: tentativas + 1, em: new Date().toISOString() });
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
export async function atenderFotoNoChip({ telefone }, env = {}) {
  if (!telefone) return 'vazio';
  if (await isAgentPausedForPhone(telefone, env)) return 'pausado';
  const supabase = getSupabaseEdge(env);
  if (supabase) {
    // Trava por leva (janela de 3 min): só a primeira foto da leva consegue gravar a chave.
    const chave = `frota_fotos_${telefoneCanonico(telefone)}_${Math.floor(Date.now() / (3 * 60 * 1000))}`;
    const { error } = await supabase.from('config').insert({ chave, valor: { em: new Date().toISOString() }, updated_at: new Date().toISOString() });
    if (error) return 'fotos_ja_respondidas';
  }
  // Espera a leva terminar de chegar antes de responder.
  await dormir(entre(4000, 6000));
  const conversa = await lerConversa(supabase, telefone);
  const pedido = await pedidoDaConversa(conversa, telefone, env);
  if (!pedido || !pedidoPago(pedido)) return atenderMensagemNoChip({ telefone, texto: 'enviei o comprovante, já paguei' }, env);
  const link = montarLinksDaMusica(pedido).linkEntrega;
  const liberado = Boolean(pedido.hasVideoAccess || pedido.videoAddonPaid);
  await responder(telefone, liberado
    ? `Recebi suas fotos! 📸😍 Ainda não consigo montar o vídeo por aqui no WhatsApp, mas na página do pedido é rapidinho: toca em *Vídeo*, escolhe essas mesmas fotos e ele sai na hora, já com a música.\n${link}\n\n${DICA_NAVEGADOR}`
    : `Que fotos lindas! 📸😍 Pra virar vídeo com a música (perfeito pro Status e pro Reels), é na página do pedido: toca em *Vídeo* e escolhe as fotos.\n${link}\n\n${DICA_NAVEGADOR}`, env);
  return 'fotos_video';
}
