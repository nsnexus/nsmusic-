// Handler do AutoResponder for WA (Android Web Server / Webhook).
// Mostra um menu e reaproveita o cérebro do suporte dos chips. Ajuste é feito só no chat do site
// (22/12/2026). Devolve `{ replies: [{ message }] }`.
// Como o AutoResponder responde direto pela notificação do app do WhatsApp:
//   - zero Evolution / zero risco de desconexão;
//   - só responde quem chamou primeiro (texto + links diretos, sem anexos).

import { tentarAtenderSuporte, classificarIntencao } from './agentSuporte.js';
import { montarLinksDaMusica } from './agentTools.js';
import { findOrderByIdOrNumber, findOrdersByPhone } from './orderLookup.js';
import {
  referenciaDePedido,
  acharPedidoInformado,
  preferirPedidoPago,
  ehAgradecimento,
  ehSoConfirmacao,
  ehSaudacaoOuMenu,
  opcaoDoMenu,
  semMensagemDoSite,
  respostaAgradecimento,
  AJUSTE_PAGO,
} from './atendimentoChip.js';
import { isAgentPausedForPhone, pauseAgentForPhone, resumeAgentForPhone } from './whatsappAgent.js';
import { telefoneCanonico } from './frotaWhatsapp.js';
import { conferirAjustesPendentes } from './ajustePago.js';
import { assinaturaAudio } from './assinaturaAudio.js';
import { getSupabaseEdge } from './supabase-edge.js';
import { acrescentarAoHistorico } from './humanizarResposta.js';
import { resolveCriarUrl } from './whatsapp.js';

const VALIDADE_ESPERA_MS = 2 * 60 * 60 * 1000;
const INTERVALO_AGRADECIMENTO_MS = 6 * 60 * 60 * 1000;

function pedidoPago(p) {
  return ['PAGAMENTO_APROVADO', 'PAGO'].includes(String(p?.paymentStatus || ''));
}

// Contato salvo na agenda chega só com o nome: a conversa dele é guardada pelo nome.
function chaveConversa(telefone, sender) {
  return telefone
    ? `autoresponder_conversa_${telefone}`
    : `autoresponder_conversa_nome_${encodeURIComponent(String(sender).toLowerCase()).slice(0, 120)}`;
}

async function lerConversa(supabase, chave) {
  if (!supabase) return {};
  try {
    const { data } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
    return data?.valor && typeof data.valor === 'object' ? data.valor : {};
  } catch {
    return {};
  }
}

async function gravarConversa(supabase, chave, valor) {
  if (!supabase) return;
  try {
    await supabase.from('config').upsert({ chave, valor, updated_at: new Date().toISOString() });
  } catch (err) {
    console.warn('[autoresponder] Falha ao gravar conversa:', err?.message);
  }
}

/**
 * Extrai { sender, telefone, message, isGroup, isTestMessage } do payload oficial do AutoResponder.
 */
export function lerPayloadAutoResponder(body) {
  const q = body?.query && typeof body.query === 'object' ? body.query : {};
  const sender = String(q.sender || '').trim();
  const message = String(q.message || '').trim();
  const isGroup = q.isGroup === true || String(q.isGroup).toLowerCase() === 'true';
  const isTestMessage = q.isTestMessage === true || String(q.isTestMessage).toLowerCase() === 'true';
  const digitos = sender.replace(/\D/g, '');
  const telefone = digitos.length >= 10 && digitos.length <= 15 ? telefoneCanonico(digitos) || digitos : '';
  return { sender, telefone, message, isGroup, isTestMessage };
}

/**
 * O app só repassa o texto da notificação: foto chega como "📷 Foto", áudio como "🎤 Mensagem de voz".
 * Sem reconhecer isso, a IA tentava responder ao texto "Foto" (22/12/2026).
 * @returns {'' | 'audio' | 'arquivo' | 'figurinha'}
 */
export function tipoDeMidia(texto) {
  const t = String(texto || '').trim();
  if (/^(🎤|🎙️?|🎵|🎧)/u.test(t) || /^(mensagem de voz|[áa]udio|voice message)(\s*\(?[\d:]+\)?)?$/iu.test(t)) return 'audio';
  if (/^(📷|📸|🖼️?|📄|📎)/u.test(t) || /^(foto|imagem|documento|photo|document)$/i.test(t) || /^\S+\.pdf(\s*\(.*\))?$/i.test(t)) return 'arquivo';
  if (/^💟/u.test(t) || /^(figurinha|sticker|gif)$/i.test(t)) return 'figurinha';
  return '';
}

const PEDE_TEXTO = 'Por aqui eu não consigo ouvir áudio. 🙏 Me escreve o que você precisa, que eu já te ajudo?';

const SITE = 'https://nsmusic.ia.br';
const PAUSA_MS = 12 * 60 * 60 * 1000;
const GRAVACAO_MS = 20 * 60 * 1000;
const MENU_REPETIDO_MS = 2 * 60 * 1000;

const OPCOES = { 1: 'ajuste', 2: 'ajuste_parado', 3: 'musicas', 4: 'paguei', 5: 'nova', 6: 'atendente' };
const MENU = [
  '*1* - Quero ajustar minha música (letra ou ritmo)',
  '*2* - Já pedi o ajuste e não ficou pronto',
  '*3* - Quero receber minhas músicas',
  '*4* - Já paguei e não liberou',
  '*5* - Quero criar uma música nova',
  '*6* - Falar com atendente',
].join('\n');

export function textoDoMenu(pedido) {
  const nome = String(pedido?.customerName || '').trim().split(/\s+/)[0];
  const oi = nome && !/^\d/.test(nome) && nome !== 'Cliente' ? `Oi, ${nome}!` : 'Oi!';
  return `${oi} Aqui é da NS Music. 🎵\n\nMe responde com o *número* do que você precisa:\n\n${MENU}`;
}

/** O navegador de dentro do WhatsApp não deixa baixar: um link só e o passo a passo para sair dele. */
export function textoDasMusicas(pedido, link) {
  const quem = String(pedido?.honoreeName || '').trim();
  return `Suas músicas${quem ? ` de ${quem}` : ''} estão prontas! 🎶 Estão aqui:\n${link}\n\n`
    + '⚠️ *Pra conseguir baixar, faz assim:*\n\n'
    + '*1.* Toca no link aí em cima\n'
    + '*2.* Quando a página abrir, toca nos *3 pontinhos* no canto de cima, na direita\n'
    + '*3.* Escolhe *Abrir no navegador* (ou *Abrir no Chrome*)\n'
    + '*4.* Agora é só tocar em *Baixar*\n\n'
    + 'O WhatsApp não deixa baixar por dentro dele, por isso precisa desse passo. 😉\n\n'
    + 'Se mesmo assim não der, me responde *6*.';
}

const AJUSTE_PARADO = /(pedi|paguei|solicitei|fiz)[^.!?\n]{0,25}ajuste|ajuste[^.!?\n]{0,40}(n[ãa]o (ficou|foi|veio|chegou|saiu|come[çc]ou|mudou)|paguei|foi pago)/i;

/** A mensagem só diz qual é o pedido ("Olá! Preciso de ajuda com o meu pedido #X"), sem dizer o problema. */
function soInformaPedido(texto, ref) {
  const resto = semMensagemDoSite(texto).replace(ref, ' ').toLowerCase()
    .replace(/[^\p{L}\d ]/gu, ' ')
    .split(/\s+/)
    .filter((p) => p && !/^(ol[áa]|oi|bom|boa|dia|tarde|noite|preciso|de|ajuda|com|o|a|meu|esse|este|pedido|[ée]|no|na|ns|music|c[óo]digo|n[úu]mero)$/.test(p));
  return resto.length === 0;
}

const linkSuporte = (pedido) => (pedido?.id ? `${SITE}/suporte?pedido=${encodeURIComponent(pedido.id)}` : `${SITE}/suporte`);

/**
 * "Já pedi o ajuste e não ficou pronto": olha todos os pedidos do cliente e diz a verdade.
 * @returns {Promise<{situacao: 'gravando'|'pronto'|'parado'|'sem_pagamento'|'nenhum', pedido?: object}>}
 */
export async function situacaoDoAjuste(pedidos, env, agora = Date.now()) {
  let ultimo = null;
  let pendente = null;
  for (const p of (pedidos || []).slice(0, 5)) {
    const aplicados = p?.ajustesAplicados ?? p?.extras?.ajustesAplicados;
    for (const a of Array.isArray(aplicados) ? aplicados : []) {
      if (!ultimo || String(a.pagoEm || '') > String(ultimo.ajuste.pagoEm || '')) ultimo = { ajuste: a, pedido: p };
    }
    // Só consulta a Efí se o pedido tiver Pix de ajuste em aberto (a função devolve vazio se não tiver).
    const conf = await conferirAjustesPendentes(p, env).catch(() => ({ pagos: [], pendentes: [] }));
    if (conf.pagos.length) return { situacao: 'gravando', pedido: p };
    if (conf.pendentes.length && !pendente) {
      const mapa = p.ajustesPendentes ?? p.extras?.ajustesPendentes ?? {};
      pendente = { pedido: p, em: String(mapa[conf.pendentes[0]]?.criadoEm || '') };
    }
  }
  if (pendente && pendente.em > String(ultimo?.ajuste.pagoEm || '')) return { situacao: 'sem_pagamento', pedido: pendente.pedido };
  if (!ultimo) return { situacao: 'nenhum', pedido: pedidos?.[0] };
  const { ajuste, pedido } = ultimo;
  if (!ajuste.ok) return { situacao: 'parado', pedido };
  if (ajuste.assinaturaAntes && assinaturaAudio(pedido) !== ajuste.assinaturaAntes) return { situacao: 'pronto', pedido };
  return { situacao: agora - Date.parse(ajuste.pagoEm || '') < GRAVACAO_MS ? 'gravando' : 'parado', pedido };
}

export async function processarAutoResponder(body, env = {}) {
  const { sender, telefone, message, isGroup, isTestMessage } = lerPayloadAutoResponder(body);
  if (isGroup || !message) return { replies: [] };
  // O mesmo celular pode ter o WhatsApp pessoal do dono: só o Business é atendido (22/12/2026).
  if (!isTestMessage && String(body?.messengerPackageName || '').trim() === 'com.whatsapp') return { replies: [] };
  if (isTestMessage) {
    return { replies: [{ message: 'Conexão com o servidor da NS Music funcionando! 🎵' }] };
  }

  const supabase = getSupabaseEdge(env);
  const chave = chaveConversa(telefone, sender);
  const [conversa, pausadoNoChip] = await Promise.all([
    lerConversa(supabase, chave),
    telefone ? isAgentPausedForPhone(telefone, env) : false,
  ]);
  const recente = (iso, prazo) => Boolean(iso) && Date.now() - Date.parse(iso) < prazo;
  const pausado = pausadoNoChip || recente(conversa.pausadoEm, PAUSA_MS);
  // Passou para o dono: o robô fica quieto por 12 h. Só "menu" chama ele de volta.
  if (pausado) {
    if (!/^menu[.!\s]*$/i.test(message)) return { replies: [] };
    if (telefone) await resumeAgentForPhone(telefone, env);
    delete conversa.pausadoEm;
  }

  const historicoComCliente = acrescentarAoHistorico(conversa.historico, 'cliente', message);
  const responder = async (texto, extra = {}) => {
    const { aguardando: _a, em: _e, pendente: _p, pedidoDoCliente: _d, ...manter } = conversa;
    await gravarConversa(supabase, chave, {
      ...manter,
      ...extra,
      ...(extra.aguardando ? { em: new Date().toISOString() } : {}),
      historico: acrescentarAoHistorico(historicoComCliente, 'atendente', texto),
    });
    return { replies: [{ message: texto }] };
  };
  const passarParaGente = async (texto, extra = {}) => {
    if (telefone) await pauseAgentForPhone(telefone, env);
    return responder(texto, { ...extra, pausadoEm: new Date().toISOString() });
  };

  let lista = null;
  const pedidosDoCliente = async () => {
    if (lista) return lista;
    const [informado, doTelefone] = await Promise.all([
      conversa.pedidoId ? findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null) : null,
      telefone ? findOrdersByPhone(telefone, env, 10).catch(() => []) : [],
    ]);
    const outros = informado?.customerPhone && !doTelefone.some((p) => p.id === informado.id)
      ? await findOrdersByPhone(informado.customerPhone, env, 10).catch(() => [])
      : doTelefone;
    lista = informado ? [informado, ...outros.filter((p) => p.id !== informado.id)] : [...outros.filter(pedidoPago), ...outros.filter((p) => !pedidoPago(p))];
    return lista;
  };

  const executar = async (opcao) => {
    if (opcao === 'nova') {
      return responder(`Que legal! 🎶 Você cria a sua música rapidinho por aqui: ${resolveCriarUrl()}\n\nÉ só contar a história, escolher o estilo e em uns 3 minutinhos ela fica pronta.`);
    }
    if (opcao === 'atendente') {
      return passarParaGente('Certo! 🙏 Já escreve aqui o que você precisa, que uma pessoa da equipe te responde nesta conversa.');
    }
    const pedidos = await pedidosDoCliente();
    const pedido = pedidos[0] || null;
    if (opcao === 'ajuste') {
      return responder(`Os ajustes de letra e ritmo são feitos no nosso suporte do site, na hora. ✍️ É por aqui:\n${linkSuporte(pedido)}\n\nLá você conta o que quer mudar e já manda gravar a versão nova.`, pedido ? { pedidoId: pedido.id } : {});
    }
    if (!pedido) {
      const tentativas = Number(conversa.tentativasPedido) || 0;
      if (tentativas >= 2) return passarParaGente('Ainda não consegui achar seu pedido. 😕 Vou deixar uma pessoa da equipe te ajudar por aqui, tá? 🙏', { tentativasPedido: 0 });
      return responder(
        tentativas === 0
          ? 'Não achei seu pedido por este contato. 🤔 Me manda o *código do pedido* (começa com NS-) ou o *número de WhatsApp* que você usou no site, que eu procuro aqui.'
          : 'Ainda não achei. 😕 Confere o código (começa com NS-) ou o telefone que você colocou no site e me manda de novo?',
        { aguardando: 'pedido', pendente: opcao, tentativasPedido: tentativas + 1 }
      );
    }
    const base = { pedidoId: pedido.id, tentativasPedido: 0 };

    if (opcao === 'ajuste_parado') {
      const s = await situacaoDoAjuste(pedidos, env);
      const alvo = s.pedido || pedido;
      const link = montarLinksDaMusica(alvo).linkEntrega;
      const extra = { ...base, pedidoId: alvo.id };
      if (s.situacao === 'gravando') return responder(`Seu ajuste está pago e a versão nova está sendo gravada. 🎙️ Leva uns 5 minutinhos e aparece aqui:\n${link}`, extra);
      if (s.situacao === 'pronto') {
        return responder(`A versão nova já ficou pronta! 🎶 Está aqui:\n${link}\n\nSe aparecer a antiga, fecha a página e abre de novo. Se não ficou como você pediu, me escreve o que faltou que a equipe vê.`, { ...extra, aguardando: 'ajuste_faltou' });
      }
      if (s.situacao === 'sem_pagamento') {
        return responder(`Conferi agora e o pagamento desse ajuste ainda não apareceu. 😕 Se já pagou, me manda o *comprovante* aqui que a equipe confere. Se ainda não pagou, é por aqui:\n${linkSuporte(alvo)}`, { ...extra, aguardando: 'comprovante_ajuste' });
      }
      if (s.situacao === 'nenhum') {
        return responder(`Não achei nenhum ajuste pago no seu pedido. 🤔 Se você já pagou, me manda o *comprovante* aqui. Se ainda não pediu, é por aqui:\n${linkSuporte(alvo)}`, { ...extra, aguardando: 'comprovante_ajuste' });
      }
      return passarParaGente('Vi aqui que seu ajuste foi pago e a versão nova não saiu como devia. 😕 Já vou passar pra equipe resolver e te respondem por aqui mesmo. 🙏', extra);
    }

    // 'musicas': entrega na hora, com o passo a passo. Prometer que o dono ia mandar deixava o cliente esperando
    // (22/12/2026). O arquivo no WhatsApp só quando o cliente não consegue baixar e pede (opção 6).
    const links = montarLinksDaMusica(pedido);
    if (!links.temMusica) return responder(`Achei seu pedido! A música ainda está sendo finalizada no estúdio. 🎵 Assim que ficar pronta ela aparece aqui:\n${links.linkEntrega}`, base);
    if (!pedidoPago(pedido)) return responder(`Sua música está pronta! 🎧 Ouve a prévia aqui:\n${links.linkEntrega}\n\nO download completo libera assim que o pagamento cair. Se você já pagou, me responde *4*.`, base);
    // Já recebeu o passo a passo há pouco e continua sem conseguir: aí sim, gente.
    if (recente(conversa.musicasEm, VALIDADE_ESPERA_MS)) {
      return passarParaGente('Poxa, ainda não deu certo? 😕 Vou passar pra equipe te ajudar com as músicas e te respondem por aqui mesmo. 🙏', { ...base, musicasEm: '' });
    }
    return responder(textoDasMusicas(pedido, links.linkEntrega), { ...base, musicasEm: new Date().toISOString() });
  };

  const midia = tipoDeMidia(message);
  if (midia === 'figurinha') return { replies: [] };
  if (midia === 'audio') return responder(PEDE_TEXTO, conversa.aguardando ? { aguardando: conversa.aguardando, ...(conversa.pendente ? { pendente: conversa.pendente } : {}) } : {});
  if (midia === 'arquivo') {
    if (String(conversa.aguardando || '').startsWith('comprovante')) {
      // O arquivo não chega ao servidor: só quem está com o celular consegue ver. Nada é liberado aqui.
      return passarParaGente('Recebi! 🙏 Vou passar pra equipe conferir e te respondem por aqui mesmo.');
    }
    return responder('Recebi seu arquivo, mas por aqui eu não consigo abrir. 😕 Se for foto pro vídeo, é só colocar na página do seu pedido. Se for comprovante, me escreve *já paguei* que eu confiro.');
  }

  const numero = opcaoDoMenu(message);
  let texto = message;
  if (numero) {
    if (OPCOES[numero] !== 'paguei') return executar(OPCOES[numero]);
    texto = 'já paguei e não liberou';
  }

  const esperando = recente(conversa.em, VALIDADE_ESPERA_MS) ? conversa.aguardando : '';
  // "ok", "👍", "kkk": fica em silêncio como gente de verdade.
  if (!esperando && ehSoConfirmacao(texto)) return { replies: [] };

  if (ehSaudacaoOuMenu(texto)) {
    // "Oi" + "boa tarde" em seguida: um menu só.
    if (!/menu/i.test(texto) && recente(conversa.menuEm, MENU_REPETIDO_MS)) return { replies: [] };
    const [pedido] = await pedidosDoCliente();
    return responder(textoDoMenu(pedido), { menuEm: new Date().toISOString() });
  }

  // Agradecimento (uma vez só a cada 6 h).
  if (ehAgradecimento(texto)) {
    if (recente(conversa.agradeceuEm, INTERVALO_AGRADECIMENTO_MS)) return { replies: [] };
    const [pedido] = await pedidosDoCliente();
    const nome = String(pedido?.customerName || '').trim().split(/\s+/)[0];
    return responder(respostaAgradecimento(nome, pedido?.honoreeName || ''), { agradeceuEm: new Date().toISOString() });
  }

  // Disse qual é o pedido: pelo código em qualquer mensagem, ou pelo telefone quando foi perguntado.
  const ref = referenciaDePedido(texto);
  if (ref || esperando === 'pedido' || !telefone) {
    const achado = await preferirPedidoPago(await acharPedidoInformado(texto, env), env);
    if (achado) {
      conversa.pedidoId = achado.id;
      lista = null;
      if (esperando === 'pedido') {
        if (conversa.pendente !== 'paguei' && Object.values(OPCOES).includes(conversa.pendente)) return executar(conversa.pendente);
        texto = 'já paguei e não liberou';
      } else if (soInformaPedido(texto, ref) || (!ref && !telefone)) {
        return responder(textoDoMenu(achado), { pedidoId: achado.id, menuEm: new Date().toISOString() });
      }
    } else if (esperando === 'pedido') {
      return executar(Object.values(OPCOES).includes(conversa.pendente) ? conversa.pendente : 'musicas');
    }
  }

  if (AJUSTE_PARADO.test(texto) || AJUSTE_PAGO.test(texto)) return executar('ajuste_parado');
  if (esperando === 'ajuste_faltou') {
    return passarParaGente('Entendi! 🙏 Vou passar isso pra equipe e te respondem por aqui mesmo.');
  }

  // Escreveu com as próprias palavras: a IA entende e leva para a mesma opção do menu.
  const alvo = conversa.pedidoId || (await pedidosDoCliente())[0]?.id || '';
  if (alvo) {
    const suporte = await tentarAtenderSuporte(telefone, texto, env, {
      pedidoId: alvo,
      canal: 'chip',
      historico: conversa.historico || [],
      ajusteNoSite: true,
    });
    if (suporte.atendido) {
      if (suporte.opcao) return executar(suporte.opcao);
      if (suporte.entregarHumano) {
        return passarParaGente('Isso eu vou passar pra uma pessoa da nossa equipe resolver com você. 🙏 Já já te respondem aqui mesmo.');
      }
      if (suporte.generico) {
        if (recente(conversa.genericoEm, VALIDADE_ESPERA_MS)) return { replies: [] };
        return responder(textoDoMenu(null), { genericoEm: new Date().toISOString(), menuEm: new Date().toISOString() });
      }
      return responder(suporte.resposta, {
        pedidoId: suporte.pedidoId || alvo,
        ...(suporte.pedirComprovante ? { aguardando: 'comprovante' } : {}),
      });
    }
    // Com pedido, só "música nova" não é atendido acima.
    return executar('nova');
  }

  // Sem pedido neste contato.
  const { intencao } = await classificarIntencao(texto, null, env).catch(() => ({ intencao: 'OUTRO' }));
  const porIntencao = {
    NOVO_PEDIDO: 'nova', FALAR_HUMANO: 'atendente', AJUSTAR_LETRA: 'ajuste', TROCAR_ESTILO: 'ajuste',
    CADE_MINHA_MUSICA: 'musicas', NAO_CONSIGO_BAIXAR: 'musicas', VIDEO: 'musicas', PAGUEI_NAO_LIBEROU: 'paguei',
  }[numero ? 'PAGUEI_NAO_LIBEROU' : intencao];
  if (porIntencao) return executar(porIntencao);
  if (recente(conversa.menuEm, VALIDADE_ESPERA_MS)) {
    return passarParaGente('Vou deixar uma pessoa da nossa equipe te responder por aqui, tá? 🙏');
  }
  return responder(textoDoMenu(null), { menuEm: new Date().toISOString() });
}
