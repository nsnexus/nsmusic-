// Handler do AutoResponder for WA (Android Web Server / Webhook).
// Mostra um menu e reaproveita o cérebro do suporte dos chips. Ajuste é feito só no chat do site e as
// músicas é o dono quem manda (22/12/2026). Devolve `{ replies: [{ message }] }`.
// Como o AutoResponder responde direto pela notificação do app do WhatsApp:
//   - zero Evolution / zero risco de desconexão;
//   - só responde quem chamou primeiro (texto + links diretos, sem anexos).

import { tentarAtenderSuporte, classificarIntencao } from './agentSuporte.js';
import { montarLinksDaMusica } from './agentTools.js';
import { findOrderByIdOrNumber, findOrdersByPhone } from './orderLookup.js';
import { buscarOutroDdd, daMesmaPessoa, porNome } from './dddTrocado.js';
import { bonusVinculadoId, pedidoEhBonus } from './bonusAutomatico.js';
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
import { acrescentarAoHistorico as acrescentar, humanizarResposta } from './humanizarResposta.js';
import { conversar, temIA, LETRA_ENVIADA } from './personaWhatsapp.js';
import { opcoesDeAprovacao } from './segundoPlano.js';
import { estaGravando, puxarResultadoDaGeracao } from './puxarGeracao.js';
import { estaGravando as gravandoVersaoNova } from './ajusteAtendente.js';
import { anotarDuvida, lerPersona } from './personaConfig.js';
import { semAtendente, serveSemAtendente, textoSemAtendente } from './ausencia.js';
import { situacaoDoKaraoke, situacaoDoPlayback, situacaoDoVideo } from './videoPronto.js';
import { linkDoArquivo } from './arquivosDoPedido.js';
import { maiorPrioridade, prioridadeDoAtendimento } from './prioridadeAtendimento.js';
import { abrirLeva } from './rajadaMensagens.js';
import { imagemDoApp, precisaLerFoto, lerFotoDoCliente, MARCA_COMPROVANTE, MARCA_FOTO } from './comprovanteWhatsapp.js';
import { resolveCriarUrl } from './whatsapp.js';

const VALIDADE_ESPERA_MS = 2 * 60 * 60 * 1000;
const INTERVALO_AGRADECIMENTO_MS = 6 * 60 * 60 * 1000;

// A atendente lê a conversa inteira: aqui o histórico é maior que o dos outros canais.
const acrescentarAoHistorico = (historico, de, texto) => acrescentar(historico, de, texto, undefined, { max: 24, letras: 700 });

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
  // As marcas são nossas: escritas por um cliente, não valem.
  const message = String(q.message || '').replace(/\[\s*(?=comprovante|foto)/gi, '(').trim();
  const isGroup = q.isGroup === true || String(q.isGroup).toLowerCase() === 'true';
  const isTestMessage = q.isTestMessage === true || String(q.isTestMessage).toLowerCase() === 'true';
  const digitos = sender.replace(/\D/g, '');
  const telefone = digitos.length >= 10 && digitos.length <= 15 ? telefoneCanonico(digitos) || digitos : '';
  // O que este app sabe fazer (1.9+). Sem isto ela não promete o que um app antigo não faz.
  const recursos = Array.isArray(body?.recursos) ? body.recursos.map(String) : [];
  return { sender, telefone, message, isGroup, isTestMessage, recursos };
}

/**
 * O app só repassa o texto da notificação: foto chega como "📷 Foto", áudio como "🎤 Mensagem de voz".
 * Sem reconhecer isso, a IA tentava responder ao texto "Foto" (22/12/2026).
 * @returns {'' | 'audio' | 'arquivo' | 'figurinha'}
 */
/** Reação com emoji chega como notificação ("Reagiu com 👍 a: ..."), mas não é mensagem para responder. */
export function ehReacao(texto) {
  return /^\s*(reagiu\b|reacted\b|removeu (a|uma) rea[çc][ãa]o|removed a reaction)/i.test(String(texto || ''));
}

const REPETIDA_MS = 10 * 60 * 1000;

/**
 * O WhatsApp reposta a notificação antiga quando algo muda na conversa (uma reação, por exemplo), e o
 * app manda a mesma mensagem de novo. Já respondida há pouco e idêntica: é repetição. Frase curta
 * ("sim", "oi") fica de fora, porque a pessoa repete de verdade.
 */
export function ehRepetida(message, historico, agora = Date.now()) {
  const texto = String(message || '').trim();
  const lista = Array.isArray(historico) ? historico : [];
  if (texto.length < 12 || lista.at(-1)?.de !== 'atendente') return false;
  const ultima = [...lista].reverse().find((m) => m.de === 'cliente');
  if (!ultima || !(agora - Date.parse(ultima.em || '') < REPETIDA_MS)) return false;
  return ultima.texto === texto || String(ultima.texto).split('\n').at(-1) === texto;
}

export function tipoDeMidia(texto) {
  const t = String(texto || '').trim();
  if (/^(🎤|🎙️?|🎵|🎧)/u.test(t) || /^(mensagem de voz|[áa]udio|voice message)(\s*\(?[\d:]+\)?)?$/iu.test(t)) return 'audio';
  if (/^(📷|📸|🖼️?|📄|📎)/u.test(t) || /^(foto|imagem|documento|photo|document)$/i.test(t) || /^\S+\.pdf(\s*\(.*\))?$/i.test(t)) return 'arquivo';
  if (/^💟/u.test(t) || /^(figurinha|sticker|gif)$/i.test(t)) return 'figurinha';
  return '';
}

const MIDIA_EM_PALAVRAS = {
  audio: '[o cliente mandou um ÁUDIO, que você não consegue ouvir: peça para escrever]',
  arquivo: '[o cliente mandou uma FOTO ou ARQUIVO, que você não consegue abrir. Com pedido NÃO PAGO, costuma ser o comprovante do Pix]',
  figurinha: '[o cliente mandou uma figurinha]',
};

const PDF_EM_PALAVRAS = '[o cliente mandou um PDF, que você não consegue abrir. Com pedido NÃO PAGO, costuma ser o comprovante: use conferir_pagamento e, se não achar, peça um PRINT DA TELA do comprovante inteiro, que print você consegue ler]';

const AJUSTE_EM_PALAVRAS = {
  gravando: 'o ajuste está pago e a versão nova está sendo gravada (uns 5 minutos); aparece na página do pedido.',
  pronto: 'a versão nova JÁ FICOU PRONTA, na página do pedido. Se aparecer a antiga, é fechar e abrir de novo.',
  parado: 'o ajuste foi pago e a versão nova NÃO saiu: problema nosso. Peça desculpa e use chamar_equipe.',
  sem_pagamento: 'o Pix do ÚLTIMO ajuste pedido não aparece no banco. Pode ser um segundo ajuste, com outro anterior já entregue: se o pedido tem mais de uma versão gravada, confie nisso. Só peça comprovante se a pessoa diz que pagou e a versão nova não veio.',
  nenhum: 'não há nenhum ajuste pago neste pedido.',
};

const PEDE_TEXTO = 'Por aqui eu não consigo ouvir áudio. 🙏 Me escreve o que você precisa, que eu já te ajudo?';

const SITE = 'https://nsmusic.ia.br';
const PAUSA_MS = 12 * 60 * 60 * 1000;
const GRAVACAO_MS = 20 * 60 * 1000;
// Antes disto o pedido pode ainda não ter sido marcado como gravando: não é falha.
const INICIO_GRAVACAO_MS = 3 * 60 * 1000;
const MENU_REPETIDO_MS = 2 * 60 * 1000;
const MAX_ENVIOS = 8;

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
  if (!ajuste.ok) return { situacao: 'parado', pedido, ajuste };
  if (ajuste.assinaturaAntes && assinaturaAudio(pedido) !== ajuste.assinaturaAntes) return { situacao: 'pronto', pedido, ajuste };
  return { situacao: agora - Date.parse(ajuste.refeitoEm || ajuste.pagoEm || '') < GRAVACAO_MS ? 'gravando' : 'parado', pedido, ajuste };
}

/**
 * O dono tocou em "Resolvido" ou "Feito" no app: a conversa volta para a atendente.
 *
 * `entregue: true` (Feito, app 1.12+): os arquivos da fila foram mandados. Fica anotado, para ela
 * saber que já foram e não mandar a mesma música de novo (31/12/2026). Os apps antigos não dizem
 * qual botão foi: sem problema em aberto e com arquivos na fila, só pode ser a entrega.
 * `continua: true` = tinha outro assunto esperando pelo dono, a conversa segue com ele.
 * @returns {Promise<{ok: boolean, continua?: boolean}>}
 */
export async function devolverParaAtendente(body, env = {}) {
  const { sender, telefone } = lerPayloadAutoResponder(body);
  const supabase = getSupabaseEdge(env);
  if (!sender || !supabase) return { ok: false };
  const chave = chaveConversa(telefone, sender);
  // Lê direto: com o banco fora, `lerConversa` devolveria vazio e gravar por cima apagaria o histórico.
  const { data, error } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
  if (error) return { ok: false };
  const conversa = data?.valor || {};
  const fila = Array.isArray(conversa.envioNaFila) ? conversa.envioNaFila : [];
  const entregue = body?.entregue === true || (body?.entregue === undefined && !conversa.atendimento && fila.length > 0);
  const codigo = String(body?.pedido || '').trim().toUpperCase();
  const foram = entregue ? fila.filter((e) => !codigo || String(e.pedido || '').toUpperCase() === codigo) : [];
  const anotado = foram.length ? {
    envioNaFila: fila.filter((e) => !foram.includes(e)),
    enviados: [...(Array.isArray(conversa.enviados) ? conversa.enviados : []), ...foram.map((e) => ({ ...e, em: new Date().toISOString() }))].slice(-MAX_ENVIOS),
  } : {};

  if (body?.entregue === true && conversa.atendimento) {
    if (foram.length) await gravarConversa(supabase, chave, { ...conversa, ...anotado });
    return { ok: true, continua: true };
  }
  if (telefone) await resumeAgentForPhone(telefone, env);
  if (data?.valor) {
    const { pausadoEm: _p, atendimento: _a, ausencia: _f, ...resto } = conversa;
    await gravarConversa(supabase, chave, { ...resto, ...anotado });
  }
  return { ok: true };
}

/**
 * O app pergunta de minuto em minuto se a versão nova saiu (pedido do dono, 24/12/2026). Quando sai,
 * devolve a mensagem para o cliente, com o link e, se não pagou, o convite para pagar.
 * Repetir a pergunta depois do aviso devolve o MESMO aviso: só acontece se a resposta se perdeu no caminho.
 * @returns {Promise<{replies: object[], fim: boolean, atendimento?: object}>}
 */
export async function acompanharGravacao(body, env = {}, agora = Date.now()) {
  const { sender, telefone } = lerPayloadAutoResponder(body);
  const supabase = getSupabaseEdge(env);
  if (!sender || !supabase) return { replies: [], fim: true };
  const chave = chaveConversa(telefone, sender);
  const { data, error } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
  if (error) return { replies: [], fim: false };
  const conversa = data?.valor || {};
  const a = conversa.acompanhando;
  if (!a?.pedidoId) return { replies: [], fim: true };
  if (a.aviso) return { replies: [{ message: a.aviso }], fim: true };
  const ausente = semAtendente((await lerPersona(env)).ausencia, agora);
  // O dono assumiu a conversa: quem fala com o cliente agora é ele.
  if (agora - Date.parse(conversa.pausadoEm || '') < PAUSA_MS && !(ausente && conversa.ausencia)) return { replies: [], fim: true };

  let pedido = await findOrderByIdOrNumber(a.pedidoId, env).catch(() => null);
  if (!pedido) return { replies: [], fim: false };
  if (gravandoVersaoNova(pedido)) {
    await puxarResultadoDaGeracao(pedido, env);
    pedido = await findOrderByIdOrNumber(a.pedidoId, env).catch(() => null) || pedido;
  }
  const gravando = gravandoVersaoNova(pedido);
  const links = montarLinksDaMusica(pedido);
  const nome = String(pedido.honoreeName || '').trim();
  const pronta = !gravando && links.temMusica && assinaturaAudio(pedido) !== a.antes;
  if (!pronta && agora - Date.parse(a.desde || '') < (gravando ? GRAVACAO_MS : INICIO_GRAVACAO_MS)) return { replies: [], fim: false };

  const daMusica = nome ? ` da música para ${nome}` : ' da sua música';
  const paga = pedidoPago(pedido) || pedidoEhBonus(pedido);
  const aviso = pronta
    ? `Prontinho, ${a.antes ? `a versão nova${daMusica}` : `a música${nome ? ` para ${nome}` : ''}`} ficou pronta! 🎶 Ouve aqui:\n${links.linkEntrega}\n\n${paga
      ? !a.antes ? 'Me conta o que achou?' : 'Se aparecer a antiga, é só fechar a página e abrir de novo. Me conta se ficou do jeito que você queria?'
      : 'Se gostou, é nessa mesma página que você faz o Pix e libera a música completa. Me conta o que achou?'}`
    : `${a.antes ? `A versão nova${daMusica}` : `A música${nome ? ` para ${nome}` : ''}`} está demorando mais do que devia, desculpa! 🙏 ${ausente ? textoSemAtendente() : 'Já chamei uma pessoa da equipe pra ver isso e te respondem por aqui mesmo.'}`;
  const atendimento = pronta ? null : {
    motivo: `A versão nova não ficou pronta (${Math.round((agora - Date.parse(a.desde || '')) / 60000)} min). Ver a gravação no painel.`,
    cliente: String(pedido.customerName || '').trim().slice(0, 80),
    homenageado: nome.slice(0, 80),
    pedido: pedido.orderNumber || '',
    telefone: telefone || '',
    prioridade: 'normal',
  };
  if (atendimento && telefone) await pauseAgentForPhone(telefone, env);
  await gravarConversa(supabase, chave, {
    ...conversa,
    pedidoId: pedido.id,
    acompanhando: { ...a, aviso },
    ...(atendimento ? { pausadoEm: new Date(agora).toISOString(), atendimento, ausencia: ausente } : {}),
    historico: acrescentarAoHistorico(conversa.historico, 'atendente', aviso),
  });
  return { replies: [{ message: aviso }], fim: true, ...(atendimento ? { atendimento: { novo: true, ...atendimento } } : {}) };
}

/** Cliente escreveu com a conversa na mão do dono: o app atualiza (ou recria) o cartão dele. */
function avisoDeEspera(conversa, telefone, message) {
  if (ehSoConfirmacao(message) || tipoDeMidia(message) === 'figurinha') return { replies: [] };
  const a = conversa?.atendimento || {};
  return {
    replies: [],
    atendimento: {
      novo: false,
      motivo: a.motivo || 'Escreveu de novo, e a atendente está quieta nesta conversa',
      cliente: a.cliente || '',
      homenageado: a.homenageado || '',
      pedido: a.pedido || '',
      telefone: telefone || '',
      prioridade: maiorPrioridade(a.prioridade, prioridadeDoAtendimento({ motivo: a.motivo, mensagem: message, pago: a.pago })),
    },
  };
}

/**
 * WhatsApp PESSOAL do dono (liberado em 25/12/2026, com os números do Business suspensos): a atendente
 * só fala com cliente. Família e amigos ficam sem resposta automática.
 */
async function ehClienteNoPessoal({ telefone, message, supabase, chave }, env) {
  if (/vim do chat de suporte|\bns ?music\b|nsmusic\.ia\.br|\bNS-[A-Z0-9]{4,}/i.test(message)) return true;
  // Número fora da agenda (na agenda, o app só recebe o nome) falando do nosso assunto.
  if (telefone && /m[úu]sica|\bpedido\b|\bletra\b|homenagem/i.test(message)) return true;
  const conversa = await lerConversa(supabase, chave);
  if (Array.isArray(conversa.historico) && conversa.historico.length) return true;
  return telefone ? (await findOrdersByPhone(telefone, env, 1)).length > 0 : false;
}

export async function processarAutoResponder(body, env = {}) {
  const { sender, telefone, message: recebida, isGroup, isTestMessage, recursos } = lerPayloadAutoResponder(body);
  let message = recebida;
  if (isGroup || !message || ehReacao(message)) return { replies: [] };
  if (isTestMessage) {
    return { replies: [{ message: 'Conexão com o servidor da NS Music funcionando! 🎵' }] };
  }

  const supabase = getSupabaseEdge(env);
  const chave = chaveConversa(telefone, sender);
  if (String(body?.messengerPackageName || '').trim() === 'com.whatsapp'
    && !(await ehClienteNoPessoal({ telefone, message, supabase, chave }, env))) return { replies: [] };

  // Pedaços de um mesmo recado viram uma resposta só. "menu" e "1".."6" respondem na hora.
  // Conversa que está com o dono: sai logo, sem segurar o app esperando (só agradecimento e "menu" seguem).
  const imediata = opcaoDoMenu(message) || /^menu[.!\s]*$/i.test(message);
  if (!imediata && !ehAgradecimento(message)) {
    const [antes, pausadoAntes] = await Promise.all([
      lerConversa(supabase, chave),
      telefone ? isAgentPausedForPhone(telefone, env) : false,
    ]);
    if ((pausadoAntes || Date.now() - Date.parse(antes.pausadoEm || '') < PAUSA_MS)
      && !(antes.ausencia && semAtendente((await lerPersona(env)).ausencia))) return avisoDeEspera(antes, telefone, message);
    // Já pedimos o print e veio o mesmo PDF: ele não entendeu, não é notificação repetida.
    const mesmoPdf = antes.pediuPrint && tipoDeMidia(message) === 'arquivo';
    if (!mesmoPdf && ehRepetida(message, antes.historico)) return { replies: [] };
  }
  const imagem = tipoDeMidia(message) === 'arquivo' ? imagemDoApp(body) : null;
  if (imagem) message = await textoDaFoto(imagem, { telefone, supabase, chave }, env) || message;
  const leva = imediata ? await abrirLeva(null, chave, message) : await abrirLeva(supabase, chave, message);
  if (!leva) return { replies: [] };
  let resposta;
  try {
    resposta = await atender({ telefone, recursos, message: leva.textos.join('\n'), textos: leva.textos, chegouOutra: leva.chegouOutra, supabase, chave }, env);
  } catch (err) {
    await leva.concluir();
    throw err;
  }
  // null: chegou mensagem mais nova no meio; as linhas ficam para ela responder por todas.
  if (!resposta) return { replies: [] };
  await leva.concluir();
  return resposta;
}

/** Foto que veio do app: vira o resultado da conferência no banco. '' = trata como foto que não abriu. */
async function textoDaFoto(imagem, { telefone, supabase, chave }, env) {
  try {
    const conversa = await lerConversa(supabase, chave);
    const informado = conversa.pedidoId ? await findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null) : null;
    const tel = telefone || informado?.customerPhone;
    const doNumero = tel ? await findOrdersByPhone(tel, env, 10).catch(() => []) : [];
    const pedidos = informado ? [informado, ...doNumero.filter((p) => p.id !== informado.id)] : doNumero;
    if (!precisaLerFoto(pedidos, String(conversa.aguardando || '').startsWith('comprovante'))) return '';
    return await lerFotoDoCliente(imagem, pedidos, env, { supabase });
  } catch (e) {
    console.warn('[autoresponder] Falha ao conferir a foto:', e?.name);
    return '';
  }
}

async function atender({ telefone, recursos, message, textos, chegouOutra, supabase, chave }, env) {
  const [conversa, pausadoNoChip, persona] = await Promise.all([
    lerConversa(supabase, chave),
    telefone ? isAgentPausedForPhone(telefone, env) : false,
    lerPersona(env),
  ]);
  const ausente = semAtendente(persona.ausencia);
  const recente = (iso, prazo) => Boolean(iso) && Date.now() - Date.parse(iso) < prazo;
  const pausado = pausadoNoChip || recente(conversa.pausadoEm, PAUSA_MS);
  // Passou para o dono: o robô fica quieto por 12 h.
  // Exceção: agradecimento ("obg/obrigado") recebe 1 despedida com Instagram/dica a cada 6 h,
  // mantendo a pausa ativa para todo o resto. Só "menu" religa o robô.
  // Passou para o dono enquanto ele não estava: ela segue ajudando até ele voltar. Aí a pausa vale.
  const naFila = pausado && ausente && Boolean(conversa.ausencia) && !/^menu[.!\s]*$/i.test(message);
  if (pausado && !naFila) {
    if (/^menu[.!\s]*$/i.test(message)) {
      if (telefone) await resumeAgentForPhone(telefone, env);
      delete conversa.pausadoEm;
    } else if (ehAgradecimento(message) && conversa.atendimento !== null) {
      // "Obrigado" depois de "vou pedir pra equipe resolver" NÃO é fim: o problema segue aberto
      // (24/12/2026). A despedida só vale quando a pausa foi pela entrega das músicas (atendimento: null).
      return { replies: [] };
    } else if (ehAgradecimento(message) && !recente(conversa.agradeceuEm, INTERVALO_AGRADECIMENTO_MS)) {
      const informado = conversa.pedidoId ? await findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null) : null;
      const doTel = !informado && telefone ? await findOrdersByPhone(telefone, env, 5).catch(() => []) : [];
      const pedido = informado || doTel.find(pedidoPago) || doTel[0] || null;
      const nome = String(pedido?.customerName || '').trim().split(/\s+/)[0];
      const msgDespedida = respostaAgradecimento(nome, pedido?.honoreeName || '', pedido);
      const historicoAtual = acrescentarAoHistorico(conversa.historico, 'cliente', message);
      await gravarConversa(supabase, chave, {
        ...conversa,
        agradeceuEm: new Date().toISOString(),
        historico: acrescentarAoHistorico(historicoAtual, 'atendente', msgDespedida),
      });
      return { replies: [{ message: msgDespedida }] };
    } else {
      return ehAgradecimento(message) ? { replies: [] } : avisoDeEspera(conversa, telefone, message);
    }
  }

  const historicoComCliente = acrescentarAoHistorico(conversa.historico, 'cliente', message);
  const responder = async (texto, extra = {}, respostaExtra = null) => {
    const { aguardando: _a, em: _e, pendente: _p, pedidoDoCliente: _d, ...manter } = conversa;
    const { anotar = '', ...campos } = extra; // `anotar`: só para a memória dela, o cliente não vê
    await gravarConversa(supabase, chave, {
      ...manter,
      ...campos,
      ...(campos.aguardando ? { em: new Date().toISOString() } : {}),
      historico: acrescentarAoHistorico(historicoComCliente, 'atendente', `${texto}${anotar}`),
    });
    // Já está com a equipe: o cartão do dono continua no app.
    const cartao = naFila && conversa.atendimento ? { atendimento: { novo: false, ...conversa.atendimento } } : null;
    return { replies: [{ message: texto }], ...(cartao || {}), ...(respostaExtra || {}) };
  };
  /** `motivo`: uma linha para o DONO ler no app. Com `audioJob`, o app já tem a fila de músicas. */
  const passarParaGente = async (textoNormal, extra = {}, respostaExtra = null, motivo = '', pedidoDaVez = null) => {
    if (telefone) await pauseAgentForPhone(telefone, env);
    const pausa = { ...extra, pausadoEm: new Date().toISOString(), ausencia: ausente };
    const job = respostaExtra?.audioJob;
    const link = job ? montarLinksDaMusica({ id: job.orderId }).linkEntrega : '';
    const texto = ausente && !serveSemAtendente(textoNormal, link) ? textoSemAtendente(link) : textoNormal;
    if (job) {
      // Os mesmos arquivos já estão na fila do dono: não duplica no app.
      const { itens, resumo, ...paraOApp } = job;
      const fila = filaDeEnvio();
      const repetida = naFila && fila.some((e) => e.id === job.orderId && itens.every((i) => e.itens?.includes(i)));
      const envioNaFila = [...fila.filter((e) => e.id !== job.orderId), { id: job.orderId, pedido: job.orderNumber, itens, resumo, em: new Date().toISOString() }].slice(-MAX_ENVIOS);
      const campos = { ...pausa, atendimento: naFila ? conversa.atendimento || null : null, envioNaFila };
      return responder(texto, campos, repetida ? null : { ...respostaExtra, audioJob: paraOApp });
    }
    const pedido = pedidoDaVez || (await pedidosDoCliente().catch(() => []))[0] || null;
    const atendimento = {
      motivo: String(motivo || 'Precisa de uma pessoa').trim().slice(0, 200),
      cliente: String(pedido?.customerName || '').trim().slice(0, 80),
      homenageado: String(pedido?.honoreeName || '').trim().slice(0, 80),
      pedido: pedido?.orderNumber || '',
      telefone: telefone || '',
      pago: pedido ? pedidoPago(pedido) || pedidoEhBonus(pedido) : undefined,
    };
    atendimento.prioridade = prioridadeDoAtendimento({ motivo: atendimento.motivo, mensagem: message, pago: atendimento.pago });
    return responder(texto, { ...pausa, atendimento }, { ...(respostaExtra || {}), atendimento: { novo: !(naFila && conversa.atendimento), ...atendimento } });
  };

  const responderHumano = async (objetivo, fallback, fatos = '', extra = {}, respostaExtra = null) => {
    const textoNatural = await humanizarResposta({
      mensagemCliente: message,
      objetivo,
      fatos,
      historico: historicoComCliente,
      fallback,
      env,
    });
    return responder(textoNatural, extra, respostaExtra);
  };

  const saudacaoDoPedido = (pedido) => {
    const nome = String(pedido?.customerName || '').trim().split(/\s+/)[0];
    const oi = nome && !/^\d/.test(nome) && nome !== 'Cliente' ? `Oi, ${nome}!` : 'Oi!';
    if (!pedido) return `${oi} Tudo bem? Me conta como posso te ajudar com a sua música.`;
    const ref = pedido.honoreeName ? ` da música de ${String(pedido.honoreeName).trim()}` : ` do seu pedido ${pedido.orderNumber || ''}`.trimEnd();
    return `${oi} Achei seu pedido${ref ? ref : ''}. Me conta como posso te ajudar!`;
  };

  const faixasDe = (pedido) => (Array.isArray(pedido?.audioFiles) && pedido.audioFiles.length ? pedido.audioFiles : [pedido?.audioUrl])
    .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
    .map((u) => u.trim())
    .slice(0, 2);

  /** A outra canção do cliente: a bônus deste pedido, ou o principal desta bônus. Só se der para mandar. */
  const outraCancao = async (pedido) => {
    const pai = pedido.parentOrderId || pedido.extras?.parentOrderId;
    const conhecidos = await pedidosDoCliente().catch(() => []);
    const id = pai || bonusVinculadoId(pedido);
    const outro = (id && (conhecidos.find((p) => p.id === id) || await findOrderByIdOrNumber(id, env).catch(() => null)))
      || (!pai && conhecidos.find((p) => (p.parentOrderId || p.extras?.parentOrderId) === pedido.id))
      || null;
    if (!outro || outro.id === pedido.id || outro.deletedAt || gravandoVersaoNova(outro) || !faixasDe(outro).length) return null;
    // A bônus é grátis para quem pagou a principal, mesmo sem o status copiado nela.
    const liberada = pedidoPago(outro) || (!pai && pedidoPago(pedido) && pedidoEhBonus(outro));
    return liberada ? outro : null;
  };

  // Arquivos esperando o "Feito" do dono. Passada a pausa, já não dá para saber se foram.
  const filaDeEnvio = () => (Array.isArray(conversa.envioNaFila) ? conversa.envioNaFila : []).filter((e) => recente(e.em, PAUSA_MS));
  const enviados = Array.isArray(conversa.enviados) ? conversa.enviados : [];

  /**
   * Pacote de arquivos para o app. Com principal e bônus prontas vão as 4 de uma vez, na mesma ordem e
   * numeração da página (1 e 2 = principal, 3 e 4 = bônus). `soEsta`: o cliente pediu só uma delas.
   * Junto vão o playback, o karaokê e o vídeo com fotos que já estiverem prontos, conferidos no nosso
   * armazenamento. `so`: 'musicas', 'playback', 'video' ou 'karaoke'. O que já foi entregue nesta
   * conversa fica de fora, a não ser com `reenviar`.
   * @returns {Promise<{job: object|null, motivo?: 'ja_enviado'|'nada', cortou?: boolean, resumo?: string}>}
   */
  const prepararEnvio = async (pedido, { soEsta = false, so = '', reenviar = false } = {}) => {
    const outra = soEsta ? null : await outraCancao(pedido);
    const ehBonus = Boolean(pedido.parentOrderId || pedido.extras?.parentOrderId);
    const cancoes = !outra ? [pedido] : ehBonus ? [outra, pedido] : [pedido, outra];
    const nomeDe = (p) => String(p.honoreeName || '').trim();
    const musicas = cancoes.flatMap((p, c) => faixasDe(p).map((url, i) => {
      const nome = nomeDe(p);
      // Número na frente: o app corta o nome do arquivo, e com nome comprido o número sumia.
      if (outra) return { tipo: 'musica', url, label: `Musica ${c * 2 + i + 1}${nome ? ` - ${nome}` : ''}` };
      return { tipo: 'musica', url, label: nome ? `${nome} - Versão ${i + 1}` : `Versão ${i + 1}` };
    }));
    if (!musicas.length) return { job: null, motivo: 'nada' };

    const salvos = async (tipo, situacaoDe, urlsDe) => (await Promise.all(cancoes.map(async (p) => {
      if (situacaoDe(p) !== 'pronto') return [];
      const links = await Promise.all(urlsDe(p).filter(Boolean).map((u) => linkDoArquivo(u, p.id, tipo, env)));
      return links.filter(Boolean).map((url) => ({ tipo, url, nome: nomeDe(p) }));
    }))).flat();
    const rotular = (lista, nome) => lista.map(({ nome: quem, ...a }, i) => ({
      ...a,
      label: `${nome}${/_com_voz-/.test(a.url) ? ' com voz' : ''}${lista.length > 1 ? ` ${i + 1}` : ''}${quem ? ` - ${quem}` : ''}`,
    }));
    const [playbacks, videosDeFotos, karaokes] = await Promise.all([
      salvos('playback', situacaoDoPlayback, (p) => [p.playbackUrl]),
      salvos('video', situacaoDoVideo, (p) => [p.videoUrl || p.extras?.videoUrl]),
      salvos('karaoke', situacaoDoKaraoke, (p) => [p.karaokeUrl, p.karaokeComVozUrl || p.extras?.karaokeComVozUrl]),
    ]);
    const todos = [...musicas, ...rotular(playbacks, 'Playback'), ...rotular(videosDeFotos, 'Video'), ...rotular(karaokes, 'Karaoke')];

    const chaveDe = (a) => a.url.split('?')[0];
    const querTipos = { musicas: ['musica'], playback: ['playback'], video: ['video', 'karaoke'], karaoke: ['karaoke'] }[so] || null;
    const pedidos = querTipos ? todos.filter((a) => querTipos.includes(a.tipo)) : todos;
    if (!pedidos.length) return { job: null, motivo: 'nada' };
    const jaForam = new Set(enviados.flatMap((e) => e.itens || []));
    const novos = reenviar ? pedidos : pedidos.filter((a) => !jaForam.has(chaveDe(a)));
    if (!novos.length) return { job: null, motivo: 'ja_enviado' };

    // O que ainda espera o "Feito" continua no pacote: o app troca o cartão antigo deste pedido.
    const naFilaDoDono = new Set(filaDeEnvio().filter((e) => e.id === pedido.id).flatMap((e) => e.itens || []));
    const soVideo = novos.every((a) => ['video', 'karaoke'].includes(a.tipo));
    const vao = todos.filter((a) => novos.includes(a) || naFilaDoDono.has(chaveDe(a))
      // App antigo não abre um pacote que só tem vídeo.
      || (soVideo && !recursos.includes('so_video') && a.tipo === 'musica'));
    const arquivo = ({ url, label }) => ({ url, label });
    const tracks = vao.filter((a) => ['musica', 'playback'].includes(a.tipo)).map(arquivo);
    const videos = vao.filter((a) => ['video', 'karaoke'].includes(a.tipo)).map(arquivo);
    const resumo = vao.map((a) => a.label).join(', ').slice(0, 300);
    const job = {
      orderId: pedido.id,
      orderNumber: pedido.orderNumber || '',
      honoreeName: [...new Set(cancoes.map(nomeDe).filter(Boolean))].join(' e '),
      phone: String(telefone || pedido.customerPhone || '').replace(/\D/g, ''),
      tracks,
      ...(videos.length ? { videos } : {}),
      itens: vao.map(chaveDe),
      resumo,
    };
    return { job, resumo, cortou: novos.length < pedidos.length };
  };

  let lista = null;
  let outroDdd = []; // mesmo final de número, outro DDD: só vale se um nome também bater
  const pedidosDoCliente = async () => {
    if (lista) return lista;
    const [informado, doTelefone, candidatos] = await Promise.all([
      conversa.pedidoId ? findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null) : null,
      telefone ? findOrdersByPhone(telefone, env, 10).catch(() => []) : [],
      telefone ? buscarOutroDdd(telefone, env) : [],
    ]);
    outroDdd = candidatos;
    const outros = informado?.customerPhone && !doTelefone.some((p) => p.id === informado.id)
      ? await findOrdersByPhone(informado.customerPhone, env, 10).catch(() => [])
      : doTelefone;
    lista = informado ? [informado, ...outros.filter((p) => p.id !== informado.id)] : [...outros.filter(pedidoPago), ...outros.filter((p) => !pedidoPago(p))];
    // DDD digitado errado num dos pedidos: entra no fim, para não virar o pedido principal da conversa.
    const mesmos = daMesmaPessoa(outroDdd, doTelefone);
    if (mesmos.length) {
      lista = lista.map((p) => mesmos.find((c) => c.id === p.id) || p);
      lista = [...lista, ...[...doTelefone, ...mesmos].filter((c) => !lista.some((p) => p.id === c.id))];
    }
    return lista;
  };

  const executar = async (opcao) => {
    if (opcao === 'nova') {
      return responder(`Que legal! 🎶 Você cria a sua música rapidinho por aqui: ${resolveCriarUrl()}\n\nÉ só contar a história, escolher o estilo e em uns 3 minutinhos ela fica pronta.`);
    }
    if (opcao === 'atendente') {
      return passarParaGente('Certo! 🙏 Já escreve aqui o que você precisa, que uma pessoa da equipe te responde nesta conversa.', {}, null, 'Pediu para falar com uma pessoa');
    }
    const pedidos = await pedidosDoCliente();
    const pedido = pedidos[0] || null;
    if (opcao === 'ajuste') {
      return responder(`Os ajustes de letra e ritmo são feitos no nosso suporte do site, na hora. ✍️ É por aqui:\n${linkSuporte(pedido)}\n\nLá você conta o que quer mudar e já manda gravar a versão nova.`, pedido ? { pedidoId: pedido.id } : {});
    }
    if (!pedido) {
      const tentativas = Number(conversa.tentativasPedido) || 0;
      if (tentativas >= 2) return passarParaGente('Ainda não consegui achar seu pedido. 😕 Vou deixar uma pessoa da equipe te ajudar por aqui, tá? 🙏', { tentativasPedido: 0 }, null, 'Não achei o pedido dele');
      return responder(
        tentativas === 0
          ? 'Não achei seu pedido por este contato. 🤔 Qual foi o *número de WhatsApp* que você colocou no site? Me manda com o DDD que eu procuro aqui.'
          : 'Ainda não achei. 😕 Confere o telefone que você colocou no site e me manda de novo, com o DDD? Se tiver o link da sua música, pode colar aqui também.',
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
      return passarParaGente('Vi aqui que seu ajuste foi pago e a versão nova não saiu como devia. 😕 Já vou passar pra equipe resolver e te respondem por aqui mesmo. 🙏', extra, null, 'Pagou o ajuste e a versão nova não saiu', pedido);
    }

    // 'musicas': quem manda é o dono (decisão de 22/12/2026).
    const links = montarLinksDaMusica(pedido);
    if (!links.temMusica) return responder(`Achei seu pedido! A música ainda está sendo finalizada no estúdio. 🎵 Assim que ficar pronta ela aparece aqui:\n${links.linkEntrega}`, base);
    if (!pedidoPago(pedido)) return responder(`Sua música está pronta! 🎧 Ouve a prévia aqui:\n${links.linkEntrega}\n\nO download completo libera assim que o pagamento cair. Se você já pagou, me responde *4*.`, base);
    const nomeHomenageado = String(pedido.honoreeName || '').trim();
    const { job: audioJob } = await prepararEnvio(pedido, { reenviar: true });
    return passarParaGente(
      `Achei seu pedido${nomeHomenageado ? `, a música de ${nomeHomenageado}` : ''}! 🎶 Já vou te mandar suas músicas por aqui, só um instantinho.`,
      base,
      audioJob ? { audioJob } : null,
    );
  };

  /** A atendente responde (src/lib/personaWhatsapp.js). undefined = não deu, segue o caminho antigo. */
  const personaResponde = async (mensagens) => {
    const comecou = Date.now();
    const pedidos = await pedidosDoCliente();
    // O aviso do estúdio às vezes não chega: conversar sobre o pedido já puxa a versão que ficou pronta.
    const { emSegundoPlano } = opcoesDeAprovacao();
    if (emSegundoPlano) pedidos.filter(estaGravando).slice(0, 2).forEach((p) => emSegundoPlano(puxarResultadoDaGeracao(p, env)));
    const r = await conversar({
      mensagens,
      historico: conversa.historico || [],
      nota: conversa.nota || '',
      pedidos,
      pedidoId: conversa.pedidoId || '',
      esperandoComprovante: String(conversa.aguardando || '').startsWith('comprovante'),
      proposta: conversa.proposta || null,
      telefone,
      recursos,
      ausente,
      naFila,
      enviados,
    }, env, {
      persona,
      prepararEnvio,
      // Achou um: traz todos os do mesmo número junto, para ela poder listar.
      procurarPedido: async (ref, nome) => {
        if (nome) {
          const doNome = porNome(outroDdd, nome);
          if (doNome.length || !ref) return doNome;
        }
        const achado = await preferirPedidoPago(await acharPedidoInformado(ref, env), env);
        if (!achado) return [];
        const outros = achado.customerPhone ? await findOrdersByPhone(achado.customerPhone, env, 10).catch(() => []) : [];
        return [achado, ...outros.filter((p) => p.id !== achado.id)];
      },
      emSegundoPlano,
      verAjuste: async (lista) => {
        const { situacao, ajuste } = await situacaoDoAjuste(lista, env);
        if (!ajuste) return AJUSTE_EM_PALAVRAS[situacao];
        const oque = [
          ajuste.voz ? `a VOZ para ${ajuste.voz}` : '',
          ajuste.tipo === 'ritmo' ? `o RITMO${ajuste.estilo ? ` para ${ajuste.estilo}` : ''}` : '',
          ajuste.tipo === 'letra' || ajuste.instrucao ? `a LETRA${ajuste.instrucao ? ` ("${ajuste.instrucao}")` : ''}` : '',
        ].filter(Boolean).join(' e ');
        return `${AJUSTE_EM_PALAVRAS[situacao]}${oque ? ` Esse ajuste mudou SÓ ${oque}. Se a pessoa pediu outra coisa (a pronúncia do nome, por exemplo) e não está aí, ela NÃO foi atendida: não diga que ficou pronto, peça desculpa e use chamar_equipe com o motivo.` : ''}`;
      },
    });
    if (r.falhou) {
      // Sem IA ou desligada: o robô antigo atende. Se ela tentou e não conseguiu, o antigo costuma
      // ficar calado ou estourar o tempo do app: melhor pedir de novo e, na 2ª vez, chamar gente.
      if (r.motivo !== 'sem_resposta_valida' && Date.now() - comecou < 12000) return undefined;
      if (await chegouOutra()) return null;
      if (Number(conversa.enroladas) >= 1) {
        return passarParaGente('Deixa eu chamar uma pessoa da equipe pra ver isso direitinho com você, tá? 🙏 Te respondem aqui mesmo.', { enroladas: 0 }, null, `Não consegui entender. Ele disse: ${mensagens.join(' / ').slice(0, 140)}`);
      }
      return responder('Me embolei aqui, desculpa! 😅 Me conta de novo, em uma frase, o que você quer que eu faça na música?', { enroladas: 1 });
    }
    // Já mandou gravar ou trocou a versão: esta resposta sai de qualquer jeito, senão o próximo turno não saberia.
    if (!r.gravou && await chegouOutra()) return null;
    if (r.duvida) await anotarDuvida(supabase, { duvida: r.duvida, mensagem: mensagens.join(' / ') });

    const extra = {
      nota: r.nota,
      enroladas: 0,
      proposta: r.proposta || null,
      ...(r.pedido ? { pedidoId: r.pedido.id } : {}),
      ...(/comprovante/i.test(r.resposta) || String(conversa.aguardando || '').startsWith('comprovante') ? { aguardando: 'comprovante' } : {}),
    };
    // Tem gravação andando: o app pergunta de minuto em minuto e avisa o cliente quando ficar pronta.
    const emGravacao = recursos.includes('acompanhar') ? [r.pedido, ...pedidos].find((p) => p && gravandoVersaoNova(p)) : null;
    const acompanhar = emGravacao ? { acompanhar: true } : null;
    if (emGravacao && conversa.acompanhando?.pedidoId === emGravacao.id && !conversa.acompanhando.aviso && !r.gravou) {
      extra.acompanhando = conversa.acompanhando;
    } else {
      extra.acompanhando = emGravacao ? { pedidoId: emGravacao.id, desde: new Date().toISOString(), antes: assinaturaAudio(emGravacao) } : null;
    }
    if (r.acao === 'silencio') {
      await gravarConversa(supabase, chave, { ...conversa, nota: r.nota, proposta: r.proposta || null, acompanhando: extra.acompanhando, historico: historicoComCliente });
      return { replies: [], ...(acompanhar || {}) };
    }
    // Despedida: a fala é dela; o Instagram e a dica do tema entram 1 vez a cada 6 h.
    if (r.acao === 'despedida' && !recente(conversa.agradeceuEm, INTERVALO_AGRADECIMENTO_MS)) {
      const convite = respostaAgradecimento('', '', r.pedido).split('\n\n').slice(1).join('\n\n');
      return responder(`${r.resposta}\n\n${convite}`, { ...extra, agradeceuEm: new Date().toISOString() });
    }
    if (r.acao === 'chamar_equipe') return passarParaGente(r.resposta, extra, null, r.motivo || r.duvida || `Ele disse: ${mensagens.join(' / ').slice(0, 140)}`, r.pedido);
    if (r.acao === 'mandar_musicas') return passarParaGente(r.resposta, extra, { audioJob: r.envio });
    const saida = await responder(r.resposta, { ...extra, ...(r.acao === 'mandar_letra' ? { anotar: ` ${LETRA_ENVIADA}` } : {}) }, acompanhar);
    if (r.letraNova) saida.replies.push({ message: r.letraNova.slice(0, 3500) });
    if (r.acao === 'mandar_letra') saida.replies.push({ message: String(r.pedido.lyrics).trim().slice(0, 3500) });
    return saida;
  };

  const tipos = textos.map(tipoDeMidia);
  if (tipos.every((t) => t === 'figurinha')) return { replies: [] };
  const temArquivo = tipos.includes('arquivo');
  const fotoLida = textos.some((t) => t.startsWith(MARCA_COMPROVANTE) || t.startsWith(MARCA_FOTO));
  // PDF não vem na notificação; o print dele, sim. Pede uma vez; se vier PDF de novo, vai para gente.
  const pdf = recursos.includes('imagem') && textos.some((t) => /^📄|\.pdf\b/i.test(t));
  if (pdf && !fotoLida && String(conversa.aguardando || '').startsWith('comprovante') && !conversa.pediuPrint) {
    return responder('Recebi! 🙏 PDF eu não consigo abrir por aqui. Abre ele aí e me manda um *print da tela*, com o comprovante inteiro, que eu confiro na hora?', { aguardando: 'comprovante', pediuPrint: true });
  }
  if (temArquivo && !fotoLida && String(conversa.aguardando || '').startsWith('comprovante')) {
    // O arquivo não chega ao servidor: só quem está com o celular consegue ver. Nada é liberado aqui.
    return passarParaGente('Recebi! 🙏 Vou passar pra equipe conferir e te respondem por aqui mesmo.', {}, null, 'Mandou o comprovante do Pix: conferir e liberar');
  }
  if (tipos.some(Boolean) || fotoLida) {
    const r = await personaResponde(textos.map((t, i) => (pdf && tipos[i] === 'arquivo' ? PDF_EM_PALAVRAS : MIDIA_EM_PALAVRAS[tipos[i]]) || t));
    if (r !== undefined) return r;
    if (fotoLida) return passarParaGente('Recebi! 🙏 Vou passar pra equipe conferir e te respondem por aqui mesmo.', {}, null, 'Mandou uma foto (parece comprovante do Pix): conferir');
  }
  const midia = tipos.every(Boolean) ? tipos.find((t) => t !== 'figurinha') : '';
  if (midia === 'audio') return responder(PEDE_TEXTO, conversa.aguardando ? { aguardando: conversa.aguardando, ...(conversa.pendente ? { pendente: conversa.pendente } : {}) } : {});
  if (midia === 'arquivo') {
    return responder('Recebi seu arquivo, mas por aqui eu não consigo abrir. 😕 Se for foto pro vídeo, é só colocar na página do seu pedido. Se for comprovante, me escreve *já paguei* que eu confiro.');
  }

  // Só mostra o menu numerado se o cliente pedir literalmente "menu".
  // Número solto só é opção do menu se o menu foi a última coisa enviada; senão é resposta da conversa.
  const ultima = (conversa.historico || []).at(-1);
  const menuNaTela = ultima?.de === 'atendente' && String(ultima.texto).includes('*1* -');
  const numero = menuNaTela || !temIA(env) ? opcaoDoMenu(message) : null;
  let texto = message;
  if (numero) {
    const comAtendente = OPCOES[numero] === 'ajuste' && temIA(env);
    if (OPCOES[numero] !== 'paguei' && !comAtendente) return executar(OPCOES[numero]);
    texto = comAtendente ? 'quero ajustar minha música (letra ou ritmo)' : 'já paguei e não liberou';
  }

  const esperando = recente(conversa.em, VALIDADE_ESPERA_MS) ? conversa.aguardando : '';
  // "ok", "👍", "kkk": fica em silêncio como gente de verdade.
  // Mas "sim" ou "ok" logo depois de uma pergunta é resposta, não fim de conversa.
  const perguntou = ultima?.de === 'atendente' && String(ultima.texto).includes('?');
  if (!esperando && !perguntou && ehSoConfirmacao(texto)) return { replies: [] };

  if (/^menu[.!\s]*$/i.test(texto.trim())) {
    const [pedido] = await pedidosDoCliente();
    return responder(textoDoMenu(pedido), { menuEm: new Date().toISOString() });
  }

  // Agradecimento também é com ela: "Emocionante" respondendo "que ritmo você quer?" não é elogio (23/12/2026).
  const r = await personaResponde(numero ? [texto] : textos);
  if (r !== undefined) return r;

  // ---------- Daqui para baixo: reserva, quando a IA está fora do ar ou a atendente está desligada ----------
  if (!esperando && ehSoConfirmacao(texto)) return { replies: [] };

  if (ehSaudacaoOuMenu(texto)) {
    // "Oi" + "boa tarde" em seguida: responde uma vez só.
    if (recente(conversa.menuEm, MENU_REPETIDO_MS)) return { replies: [] };
    const [pedido] = await pedidosDoCliente();
    const fallback = saudacaoDoPedido(pedido);
    const fatos = pedido ? [
      `Cliente: ${pedido.customerName || 'não informado'}`,
      `Homenageado: ${pedido.honoreeName || 'não informado'}`,
      `Pedido: ${pedido.orderNumber || pedido.id}`,
      `Pago: ${pedidoPago(pedido) ? 'sim' : 'não'}`,
    ].join('\n') : 'Ainda não há pedido encontrado para este contato.';
    return responderHumano(
      'Cumprimente de forma calorosa, curta e humana (1 a 2 frases) e pergunte no que pode ajudar. NUNCA mande menu numerado.',
      fallback,
      fatos,
      { menuEm: new Date().toISOString(), ...(pedido ? { pedidoId: pedido.id } : {}) },
    );
  }

  // Agradecimento (uma vez só a cada 6 h).
  if (ehAgradecimento(texto) && !perguntou) {
    if (recente(conversa.agradeceuEm, INTERVALO_AGRADECIMENTO_MS)) return { replies: [] };
    const [pedido] = await pedidosDoCliente();
    const nome = String(pedido?.customerName || '').trim().split(/\s+/)[0];
    return responder(respostaAgradecimento(nome, pedido?.honoreeName || '', pedido), { agradeceuEm: new Date().toISOString() });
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
        const fallback = saudacaoDoPedido(achado);
        const fatos = [
          `Cliente: ${achado.customerName || 'não informado'}`,
          `Homenageado: ${achado.honoreeName || 'não informado'}`,
          `Pedido: ${achado.orderNumber || achado.id}`,
          `Pago: ${pedidoPago(achado) ? 'sim' : 'não'}`,
          `Tem música pronta: ${Boolean(achado.audioUrl || achado.audioFiles?.length) ? 'sim' : 'não'}`,
        ].join('\n');
        return responderHumano(
          'Confirme que encontrou o pedido (cite o homenageado se houver) e pergunte como pode ajudar. Curto e natural, sem menu numerado.',
          fallback,
          fatos,
          { pedidoId: achado.id, menuEm: new Date().toISOString() },
        );
      }
    } else if (esperando === 'pedido') {
      return executar(Object.values(OPCOES).includes(conversa.pendente) ? conversa.pendente : 'musicas');
    }
  }

  if (AJUSTE_PARADO.test(texto) || AJUSTE_PAGO.test(texto)) return executar('ajuste_parado');
  if (esperando === 'ajuste_faltou') {
    return passarParaGente('Entendi! 🙏 Vou passar isso pra equipe e te respondem por aqui mesmo.', {}, null, `Ele disse: ${message.slice(0, 140)}`);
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
        return passarParaGente('Isso eu vou passar pra uma pessoa da nossa equipe resolver com você. 🙏 Já já te respondem aqui mesmo.', {}, null, `Ele disse: ${message.slice(0, 140)}`);
      }
      if (suporte.generico) {
        if (recente(conversa.genericoEm, VALIDADE_ESPERA_MS)) return { replies: [] };
        return responder(suporte.resposta || saudacaoDoPedido(null), { genericoEm: new Date().toISOString(), menuEm: new Date().toISOString() });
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
  }[numero && OPCOES[numero] === 'paguei' ? 'PAGUEI_NAO_LIBEROU' : intencao];
  if (porIntencao) return executar(porIntencao);
  if (recente(conversa.menuEm, VALIDADE_ESPERA_MS)) {
    return passarParaGente('Vou deixar uma pessoa da nossa equipe te responder por aqui, tá? 🙏', {}, null, `Ele disse: ${message.slice(0, 140)}`);
  }
  return responderHumano(
    'Cumprimente de forma natural e diga que não achou o pedido por este contato ainda; pergunte o número de WhatsApp que a pessoa colocou no site (não peça código). Sem menu numerado.',
    'Oi! Ainda não achei seu pedido por este contato. Me manda o número de WhatsApp que você colocou no site, com o DDD, que eu já vejo pra você.',
    'Sem pedido localizado ainda.',
    { aguardando: 'pedido', pendente: 'musicas', menuEm: new Date().toISOString() },
  );
}
