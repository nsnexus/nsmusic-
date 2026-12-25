// Cérebro do chat de suporte do site (/suporte), a página com cara de conversa que substitui o link
// do WhatsApp de suporte (ideia do dono do estúdio, 25/11/2026).
//
// Cada ação recebe o pedido já carregado e devolve MENSAGENS estruturadas que a página desenha
// (texto com opções, áudio, arquivo, link, Pix). O que custa dinheiro ou libera produto continua
// passando pelos mesmos pontos únicos do resto do sistema:
//   - pagamento do pedido: /api/payments/create + /api/payments/status (o chat só chama as rotas);
//   - "já paguei": conferirPagamento (consulta a Efí, nunca acredita no cliente nem em comprovante);
//   - ajuste pago: ajustePago.js, aplicado por applyPaymentApproval quando a Efí confirma.

import { runGeminiWithFailover } from './gemini.js';
import { puxarResultadoDaGeracao } from './puxarGeracao.js';
import { readEnvValue } from './envValue.js';
import { classificarIntencao } from './agentSuporte.js';
import { conferirPagamento } from './agentTools.js';
import { letraPendente, criarCobrancaAjuste, SKU_AJUSTE, limparEstilo, limparVoz, temVozClonada, assinaturaAudio, conferirAjustesPendentes, ajustesParaConferir } from './ajustePago.js';

export { assinaturaAudio };
import { findOrdersByPhone } from './orderLookup.js';
import { pedidoLiberado, pedidosPagosComAudio, agruparComBonus, dataHoraBr } from './whatsappAdm.js';
import { isBonusOrder } from './trafficSource.js';
import { temAcessoVideo } from './acessoVideo.js';
import { bonusDisponivel } from './bonusAutomatico.js';
import { getPriceForSku, skuApprovesMusic } from './pricing.js';
import { CLIMAS, climaDoCatalogo, estiloDoCatalogo } from './sunoPayload.js';
import { getOrder, updateOrder } from './supabaseDb.js';
import { numeroDoDono } from './ownerPhone.js';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite.js';

export const MENU = [
  { id: 'ritmo', label: 'Mudar o ritmo' },
  { id: 'letra', label: 'Ajustar a letra' },
  { id: 'baixar', label: 'Não consigo baixar' },
  { id: 'pagamento', label: 'Problema no pagamento' },
  { id: 'criar', label: 'Criar uma música nova' },
  { id: 'humano', label: 'Falar com atendente' },
];

const ESTILOS = ['Sertanejo', 'Pagode', 'Gospel', 'Forró', 'Funk', 'MPB', 'Arrocha', 'Piseiro', 'Carimbó'];
export const INSTAGRAM_URL = 'https://www.instagram.com/_nsmusic';
const CONVITE_INDICACAO = 'Fiz uma música personalizada na NS Music e ficou linda! Faz a sua também: https://nsmusic.ia.br';

/**
 * Fecho de atendimento bem-sucedido (cliente confirmou que deu certo): agradece, pede indicação e
 * convida para o Instagram. Pedido do dono do estúdio em 25/11/2026.
 */
export function agradecimento() {
  return [
    texto('Obrigado por confiar na NS Music! Se puder, indica a gente pra alguém que você gosta, isso ajuda muito nosso trabalho. E segue a gente no Instagram pra acompanhar as novidades:'),
    { tipo: 'link', url: INSTAGRAM_URL, titulo: 'Seguir @_nsmusic no Instagram' },
    { tipo: 'whatsapp', url: `https://wa.me/?text=${encodeURIComponent(CONVITE_INDICACAO)}`, titulo: 'Indicar para um amigo' },
    texto('Precisando de algo, é só chamar aqui. 🎶'),
  ];
}

const MAIS_ALGO = { tipo: 'texto', texto: 'Posso te ajudar em mais alguma coisa?', opcoes: MENU };
const VALIDADE_PROPOSTA_MS = 60 * 60 * 1000;

const texto = (t, opcoes) => (opcoes ? { tipo: 'texto', texto: t, opcoes } : { tipo: 'texto', texto: t });
const reais = (v) => `R$ ${Number(v).toFixed(2).replace('.', ',')}`;
const primeiroNome = (n) => (n ? String(n).trim().split(/\s+/)[0] : '');

export function pedidoEstaPago(p) {
  return p?.paymentStatus === 'PAGAMENTO_APROVADO' || p?.paymentStatus === 'PAGO';
}

export function temAudio(p) {
  return (Array.isArray(p?.audioFiles) && p.audioFiles.some(Boolean)) || Boolean(p?.audioUrl);
}

/** id de pedido aceito pelo chat: só o id longo e aleatório. Número "NS-…" é adivinhável. */
export function orderIdValido(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{12,64}$/.test(id) && !/^NS-/i.test(id);
}

function arquivosDoPedido(p, versao) {
  const faixas = Array.isArray(p.audioFiles) && p.audioFiles.some(Boolean) ? p.audioFiles.filter(Boolean) : [p.audioUrl].filter(Boolean);
  const nome = String(p.honoreeName || 'musica').normalize('NFD').replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-') || 'musica';
  return faixas.slice(0, 4).flatMap((_, i) => {
    const base = `/api/audio/proxy?orderId=${encodeURIComponent(p.id)}&faixa=${i}&v=${versao}`;
    const arquivo = `Musica-${nome}-versao-${i + 1}.mp3`;
    return [
      { tipo: 'audio', url: base, titulo: `${p.honoreeName ? `Música de ${p.honoreeName}` : 'Sua música'} · versão ${i + 1}` },
      { tipo: 'arquivo', url: `${base}&download=${encodeURIComponent(arquivo)}`, nome: arquivo },
    ];
  });
}

export const PREVIA_SEGUNDOS = 60;

/**
 * Pedido ainda não pago: prévia de 60 s de cada versão (o mesmo corte da página do pedido), a
 * pergunta "gostou?" e os dois caminhos para pagar — Pix aqui ou a página do pedido (cartão).
 * Pedido do dono do estúdio em 26/11/2026: ninguém paga sem ouvir.
 */
export function acaoPrevia(pedido, { pronta = false } = {}) {
  const faixas = Array.isArray(pedido.audioFiles) && pedido.audioFiles.some(Boolean) ? pedido.audioFiles.filter(Boolean) : [pedido.audioUrl].filter(Boolean);
  const versao = assinaturaAudio(pedido);
  const previas = faixas.slice(0, 2).map((_, i) => ({
    tipo: 'audio',
    previa: PREVIA_SEGUNDOS,
    url: `/api/audio/proxy?orderId=${encodeURIComponent(pedido.id)}&faixa=${i}&v=${versao}`,
    titulo: `Prévia · versão ${i + 1}`,
  }));
  const sku = pedido.paymentIntentSku && getPriceForSku(pedido.paymentIntentSku) ? pedido.paymentIntentSku : 'audio_only';
  const para = pedido.honoreeName ? ` pra *${String(pedido.honoreeName).trim()}*` : '';
  const versoes = previas.length > 1 ? `as ${previas.length} versões` : 'a música';
  return {
    mensagens: [
      texto(`${pronta ? `Sua música${para} ficou pronta!` : `Sua música${para} está prontinha!`} 🎶 Ouve a prévia de ${PREVIA_SEGUNDOS} segundos${previas.length > 1 ? ' de cada versão' : ''}:`),
      ...previas,
      texto(`Gostou? Pra liberar ${versoes} completa${previas.length > 1 ? 's' : ''} em MP3 HD é só pagar ${reais(getPriceForSku(sku))}. Pode ser no Pix aqui mesmo ou no cartão, pela página do seu pedido.`, [
        { id: 'quero_completas', label: 'Amei! Quero pagar no Pix' },
        MENU[5],
      ]),
      { tipo: 'link', url: `/entrega?orderId=${encodeURIComponent(pedido.id)}`, titulo: 'Abrir a página do meu pedido' },
    ],
  };
}

async function linkAtendente(pedido, env, mensagem = '') {
  const msgChip = (mensagem || `Olá! Vim do chat de suporte do site. Pedido ${pedido?.orderNumber || ''}`).trim();
  // Números de atendimento da frota primeiro (rodando entre eles); sem nenhum, o número do painel.
  const { linkDeAtendimento } = await import('./frotaWhatsapp.js');
  const pelaFrota = await linkDeAtendimento(env, { telefone: pedido?.customerPhone || '', texto: msgChip });
  if (pelaFrota) return pelaFrota;
  let numero = WHATSAPP_SUPORTE_PADRAO;
  try {
    numero = normalizarNumeroWhatsapp((await lerConfigSite(env))?.whatsappSuporte) || numero;
  } catch { /* fica o padrão */ }
  const msg = (mensagem || `Olá! Vim do chat de suporte do site. Pedido ${pedido?.orderNumber || ''}`).trim();
  return `https://wa.me/${numero}?text=${encodeURIComponent(msg)}`;
}

/**
 * Número com mais de um pedido: o cliente escolhe sobre qual quer falar antes de qualquer coisa
 * (senão "mudar o ritmo" cairia no pedido errado).
 */
export function gruposDoNumero(pedidos) {
  return agruparComBonus(pedidos || []);
}

export function listaDePedidos(pedidos) {
  const grupos = gruposDoNumero(pedidos).slice(0, 9);
  const opcoes = grupos.map(({ principal: p, pedidos: doGrupo }) => {
    const quando = dataHoraBr(p.createdAt).split(' às ')[0];
    const situacao = pedidoLiberado(p, pedidos) ? 'paga' : temAudio(p) ? 'aguardando pagamento' : 'em produção';
    const nome = p.honoreeName ? `Música de ${String(p.honoreeName).slice(0, 30)}` : `Pedido ${p.orderNumber || ''}`.trim();
    const bonus = doGrupo.length > 1 ? ' · com bônus' : '';
    return { id: `pedido:${p.id}`, label: `${nome} · ${quando} · ${situacao}${bonus}` };
  });
  return texto(`Achei ${grupos.length} pedidos nesse número. Sobre qual deles você quer falar?`, opcoes);
}

/** Os pedidos do mesmo telefone, o grupo (principal + bônus) deste pedido e se ele está liberado. */
export async function contextoDoPedido(pedido, env = {}) {
  const todos = pedido.customerPhone ? await findOrdersByPhone(pedido.customerPhone, env, 20) : [];
  const lista = todos.some((p) => p.id === pedido.id) ? todos : [pedido, ...todos];
  const grupo = gruposDoNumero(lista).find((g) => g.pedidos.some((p) => p.id === pedido.id))?.pedidos || [pedido];
  return { lista, grupo, liberado: pedidoLiberado(pedido, lista) };
}

/**
 * Arquivos das músicas liberadas do pedido (principal + bônus do mesmo grupo), para entregar fora do
 * chat (botão "Receber minhas músicas" do WhatsApp oficial). URLs relativas ao site, do proxy de áudio.
 */
export async function faixasParaEntregar(pedido, env = {}) {
  if (!pedido || !temAudio(pedido)) return { liberado: false, faixas: [] };
  const { lista, grupo, liberado } = await contextoDoPedido(pedido, env);
  if (!liberado) return { liberado: false, faixas: [] };
  const pagos = pedidosPagosComAudio(grupo).filter((p) => pedidoLiberado(p, lista));
  const faixas = (pagos.length ? pagos : [pedido])
    .flatMap((p) => arquivosDoPedido(p, assinaturaAudio(p)).filter((m) => m.tipo === 'arquivo').map((m) => ({ url: m.url, nome: m.nome })));
  return { liberado: true, faixas };
}

/** Pedido com música bônus: pergunta em qual das músicas fazer a ação. */
function escolherMusica(ctx, acao, pergunta) {
  const musicas = ctx.grupo.filter(temAudio);
  if (musicas.length < 2) return null;
  return {
    mensagens: [texto(pergunta, musicas.map((p, i) => ({
      id: `alvo:${p.id}:${acao}`,
      label: `${i === 0 ? 'Música principal' : 'Música bônus'}${p.musicStyle ? ` · ${String(p.musicStyle).slice(0, 25)}` : ''}${p.honoreeName ? ` (${String(p.honoreeName).slice(0, 20)})` : ''}`,
    })))],
  };
}

export function saudacao(pedido, ctx = null) {
  const nome = primeiroNome(pedido.customerName);
  const comBonus = ctx && ctx.grupo.filter(temAudio).length > 1 ? ' (com a música bônus)' : '';
  const de = pedido.honoreeName ? ` da música de *${String(pedido.honoreeName).trim()}*${comBonus}` : comBonus;
  const liberado = ctx ? ctx.liberado : pedidoEstaPago(pedido);
  const situacao = !temAudio(pedido)
    ? ' Ela ainda está sendo finalizada no estúdio.'
    : (liberado ? '' : ' Ele ainda está aguardando o pagamento.');
  return [
    texto(`Oi${nome ? `, ${nome}` : ''}! Aqui é o suporte da NS Music. Já encontrei seu pedido${de}.${situacao}`),
    texto('Como posso te ajudar? Toque numa opção ou, se preferir, escreva ou mande um áudio.', MENU),
  ];
}

// ---------- Ações ----------

// Ajuste pago cuja nova versão ainda não chegou: o áudio do pedido é o MESMO de antes do ajuste.
// Enquanto isso, mandar "a música" seria mandar a versão antiga (29/11/2026: clientes recebiam a
// primeira versão e voltavam reclamando).
const AJUSTE_ATRASADO_MIN = 15;
const AJUSTE_ESQUECER_HORAS = 24;
export function ajusteAindaGravando(pedido, agora = Date.now()) {
  const ultimo = (Array.isArray(pedido?.ajustesAplicados) ? pedido.ajustesAplicados : []).slice().reverse().find((a) => a?.ok);
  if (!ultimo?.assinaturaAntes) return null;
  if (assinaturaAudio(pedido) !== ultimo.assinaturaAntes) return null;
  const minutos = (agora - Date.parse(ultimo.pagoEm || 0)) / 60000;
  if (!Number.isFinite(minutos) || minutos < 0 || minutos > AJUSTE_ESQUECER_HORAS * 60) return null;
  return { ajuste: ultimo, minutos, atrasado: minutos >= AJUSTE_ATRASADO_MIN };
}

async function avisarAjusteAtrasado(pedido, ajuste, env) {
  // Uma vez por ajuste: a flag guarda o txid já avisado.
  if ((pedido.ajusteAtrasoAvisado ?? pedido.extras?.ajusteAtrasoAvisado) === ajuste.txid) return;
  try {
    await updateOrder(pedido.id, { ajusteAtrasoAvisado: ajuste.txid }, env);
    const { sendWApiTextMessage } = await import('./whatsapp.js');
    await sendWApiTextMessage(numeroDoDono(env), `⚠️ *Ajuste pago sem nova versão*\n\nPedido: ${pedido.orderNumber || pedido.id}\n`
      + `Pago há ${Math.round((Date.now() - Date.parse(ajuste.pagoEm || 0)) / 60000)} min e a nova versão ainda não chegou. O cliente está pedindo a música no chat. Precisa gerar à mão.`, env);
  } catch (err) {
    console.warn('[suporteChat] Falha ao avisar ajuste atrasado:', err?.message);
  }
}

async function acaoBaixar(pedido, env, { comPagamento = true, ctx = null } = {}) {
  const gravando = temAudio(pedido) ? ajusteAindaGravando(pedido) : null;
  if (gravando && !gravando.atrasado) {
    return {
      mensagens: [texto('Sua nova versão ainda está sendo gravada no estúdio. 🎶 Leva só uns minutinhos: fica aqui que eu te mostro assim que ficar pronta.')],
      aguardar: { tipo: 'musica', assinatura: gravando.ajuste.assinaturaAntes },
    };
  }
  if (gravando?.atrasado) {
    await avisarAjusteAtrasado(pedido, gravando.ajuste, env);
    return {
      mensagens: [texto('Sua nova versão está demorando mais que o normal pra gravar. Já avisei a equipe e ela vai finalizar pra você. Assim que ficar pronta, ela aparece aqui e na página da sua música.', [MENU[5]])],
    };
  }
  if (!temAudio(pedido)) {
    return { mensagens: [texto('Sua música ainda está sendo finalizada no estúdio. 🎵 Assim que ficar pronta, ela aparece aqui e em "Minhas músicas".', [MENU[5]])] };
  }
  const { lista, grupo, liberado } = ctx || await contextoDoPedido(pedido, env);
  if (!liberado) {
    if (!comPagamento) return { mensagens: [texto('O download libera assim que o pagamento for confirmado.')] };
    return acaoPrevia(pedido);
  }
  const pedidos = pedidosPagosComAudio(grupo).filter((p) => pedidoLiberado(p, lista));
  const alvo = pedidos.length ? pedidos : [pedido];
  return {
    mensagens: [
      texto(alvo.length > 1 ? 'Aqui estão a música principal e a bônus, pode ouvir e baixar por aqui mesmo:' : 'Aqui está sua música, pode ouvir e baixar por aqui mesmo:'),
      ...alvo.flatMap((p) => arquivosDoPedido(p, assinaturaAudio(p))),
      texto('Toque no arquivo pra salvar no celular. Se não baixar, toque nos três pontinhos (⋮) lá em cima e escolha *Abrir no navegador*, depois tente de novo.', [
        { id: 'deu_certo', label: 'Consegui, obrigado!' },
        MENU[5],
      ]),
    ],
  };
}

async function acaoPagamento(pedido, env, ctx = null) {
  if (ctx ? ctx.liberado : pedidoEstaPago(pedido)) {
    const b = await acaoBaixar(pedido, env, { comPagamento: false, ctx });
    return { mensagens: [texto('Seu pagamento já está confirmado. ✅'), ...b.mensagens] };
  }
  // Já existe Pix? Confere na Efí antes de gerar outro: muita gente pagou e só não liberou.
  if (pedido.paymentIntentId) {
    const conf = await conferirPagamento(pedido, env);
    if (conf.ok && (conf.estado === 'liberado_agora' || conf.estado === 'ja_estava_pago')) return acaoPago(pedido.id, env);
  }
  const atual = pedido.paymentIntentSku;
  const sku = atual && atual !== 'impacto' && skuApprovesMusic(atual) && getPriceForSku(atual) ? atual : 'audio_only';
  return {
    mensagens: [texto(`Seu pedido ainda está aguardando o pagamento de ${reais(getPriceForSku(sku))}. Gerei um Pix novo pra você:`)],
    gerarPix: { sku },
  };
}

async function acaoJaPaguei(pedido, env, ctx = null) {
  // Pedido já pago com Pix de ajuste em aberto: o "já paguei" é do ajuste.
  if ((ctx ? ctx.liberado : pedidoEstaPago(pedido)) && ajustesParaConferir(pedido).length) return acaoAjusteJaPaguei(pedido, env);
  if (ctx ? ctx.liberado : pedidoEstaPago(pedido)) return acaoPagamento(pedido, env, ctx);
  const conf = await conferirPagamento(pedido, env);
  if (conf.ok && (conf.estado === 'liberado_agora' || conf.estado === 'ja_estava_pago')) return acaoPago(pedido.id, env);
  // Cliente diz que pagou e o banco não mostra: além de seguir conferindo sozinho, já entrega o
  // WhatsApp do atendente com o pedido na mensagem, para mandar o comprovante (pedido do dono do
  // estúdio em 27/11/2026). O comprovante não libera nada sozinho: quem libera é a Efí ou a equipe.
  const contato = {
    tipo: 'whatsapp',
    url: await linkAtendente(pedido, env, `Olá! Já paguei o pedido ${pedido.orderNumber || pedido.id} e ainda não liberou. Vou mandar o comprovante.`),
    titulo: 'Falar com o atendente no WhatsApp',
  };
  if (!conf.ok) {
    return {
      mensagens: [
        texto('Não consegui falar com o banco agora. Vou continuar conferindo aqui sozinho e libero assim que confirmar. Se preferir, fala direto com o atendente e manda o comprovante por lá:'),
        contato,
      ],
      aguardar: { tipo: 'pagamento', txid: pedido.paymentIntentId || null, kind: 'pedido' },
    };
  }
  // Pagou um pedido novo do mesmo número (e não este): mostra o que foi pago em vez de alarmar.
  const { avisarDono, outroPedidoPago } = await import('./agentTools.js');
  const outro = await outroPedidoPago(pedido, env);
  if (outro) {
    const pago = await acaoPago(outro.id, env);
    return {
      ...pago,
      mensagens: [
        texto(`Achei seu pagamento! ✅ Ele caiu no pedido *${outro.orderNumber || outro.id}*${outro.honoreeName ? ` (música de ${outro.honoreeName})` : ''}, que já está liberado.`),
        ...(pago?.mensagens || []),
      ],
    };
  }
  if (conf.estado === 'sem_cobranca') return acaoPagamento(pedido, env);
  await avisarDono(pedido, 'cliente diz que pagou (chat de suporte)', env).catch(() => {});
  return {
    mensagens: [
      texto('Conferi agora direto no banco e o pagamento ainda não apareceu. 😕 Se você pagou há pouco, pode levar alguns minutinhos, e eu continuo conferindo aqui e libero sozinho assim que cair.'),
      texto('Pra resolver mais rápido, fala com o atendente no WhatsApp e manda o comprovante. Seu pedido já vai junto na mensagem:'),
      contato,
    ],
    aguardar: { tipo: 'pagamento', txid: pedido.paymentIntentId, kind: 'pedido' },
  };
}

/** Depois que a página viu o pagamento do pedido aprovado. */
export async function acaoPago(orderId, env) {
  const pedido = await getOrder(orderId, env);
  if (!pedido || !pedidoEstaPago(pedido)) {
    return { mensagens: [texto('Ainda estou esperando o banco confirmar. Assim que cair, eu libero aqui.')], aguardar: { tipo: 'pagamento', txid: pedido?.paymentIntentId || null, kind: 'pedido' } };
  }
  const b = await acaoBaixar(pedido, env, { comPagamento: false });
  const bonus = bonusDisponivel(pedido)
    ? [texto('E você ganhou 1 música bônus grátis nesse pedido. Quando quiser, é só usar:'), { tipo: 'link', url: `/criar?novo=1&origem=segunda_geracao&orderRef=${encodeURIComponent(pedido.id)}`, titulo: 'Criar minha música bônus' }]
    : [];
  return { mensagens: [texto('Pagamento confirmado! 🎉 Seu pedido está liberado.'), ...b.mensagens, ...bonus] };
}

const LINK_VIDEO = (pedido) => ({ tipo: 'link', url: `/entrega?orderId=${encodeURIComponent(pedido.id)}`, titulo: 'Acessar meu pedido e fazer o vídeo' });
export const FOTOS_VIDEO = { minimo: 3, maximo: 20 };

/** Pedido original de uma 2ª música (o acesso ao vídeo pode vir dele, como em /api/video/upload). */
async function paiDoPedido(pedido, ctx, env) {
  const idPai = pedido.parentOrderId || pedido.extras?.parentOrderId || pedido.originalOrderId || pedido.extras?.originalOrderId;
  if (!idPai || idPai === pedido.id) return null;
  const noGrupo = (ctx?.lista || []).find((p) => p.id === idPai);
  if (noGrupo) return noGrupo;
  return getOrder(idPai, env).catch(() => null);
}

/**
 * Dá para montar o vídeo dentro do chat? Só com música pronta, pedido liberado e vídeo pago — os
 * mesmos caminhos que /api/video/upload aceita (src/lib/acessoVideo.js). Quem decide de verdade
 * continua sendo aquela rota, na hora de salvar o vídeo; aqui é só para não oferecer à toa.
 */
export async function podeFazerVideoNoChat(pedido, ctx, env = {}) {
  if (!pedido || !temAudio(pedido)) return false;
  if (!(ctx ? ctx.liberado : pedidoEstaPago(pedido))) return false;
  return temAcessoVideo(pedido, await paiDoPedido(pedido, ctx, env));
}

/**
 * Vídeo da homenagem. É gerado no aparelho do próprio cliente: na página do pedido ou, desde
 * 05/12/2026, aqui mesmo no chat (o cliente manda as fotos na conversa e o vídeo sai na tela, para
 * quem travou na página do pedido). Sem vídeo liberado, só o link: a página mostra como liberar.
 */
export async function acaoVideo(pedido, ctx = null, env = {}) {
  if (await podeFazerVideoNoChat(pedido, ctx, env)) {
    return {
      mensagens: [
        texto('O vídeo da homenagem eu consigo fazer aqui mesmo, com você! 🎬 Você me manda as fotos nesta conversa e o vídeo sai na hora, já com a sua música. Se preferir, também dá pra fazer na página do seu pedido, na plataforma.', [
          { id: 'video_chat', label: 'Fazer meu vídeo por aqui' },
          MENU[5],
          { id: 'menu', label: 'Voltar ao menu' },
        ]),
        LINK_VIDEO(pedido),
      ],
    };
  }
  return {
    mensagens: [
      texto('O vídeo você faz direto na plataforma, na página do seu pedido. Lá você escolhe as fotos e o vídeo é gerado na hora, já com a sua música. 🎬 Pra trocar uma foto é o mesmo caminho: escolhe de novo e gera outra vez.'),
      LINK_VIDEO(pedido),
      texto('Se abrir dentro do WhatsApp e não deixar escolher as fotos, toque nos três pontinhos (⋮) e em *Abrir no navegador*.', [MENU[5], { id: 'menu', label: 'Voltar ao menu' }]),
    ],
  };
}

/**
 * Cliente escolheu fazer o vídeo pelo chat: a página passa a receber as fotos e gera o vídeo no
 * aparelho (src/lib/videoNoChat.js). O servidor só confere o acesso e diz quais músicas existem.
 */
export async function acaoVideoNoChat(pedido, ctx, env = {}, escolhido = false) {
  if (!escolhido && ctx) {
    const qual = escolherMusica(ctx, 'video_chat', 'Esse pedido tem duas músicas, e cada uma tem o seu vídeo. Pra qual delas é o vídeo?');
    if (qual) return qual;
  }
  if (!(await podeFazerVideoNoChat(pedido, ctx, env))) return acaoVideo(pedido, ctx, env);
  const faixas = Array.isArray(pedido.audioFiles) && pedido.audioFiles.some(Boolean) ? pedido.audioFiles.filter(Boolean) : [pedido.audioUrl].filter(Boolean);
  const versao = assinaturaAudio(pedido);
  return {
    mensagens: [texto(`Bora! Me manda de ${FOTOS_VIDEO.minimo} a ${FOTOS_VIDEO.maximo} fotos aqui na conversa. 📸 Toca no clipe 📎 aqui embaixo e escolhe as fotos (dá pra marcar várias de uma vez). Elas entram no vídeo na ordem em que você mandar.`)],
    video: {
      orderId: pedido.id,
      ...FOTOS_VIDEO,
      nome: pedido.honoreeName ? String(pedido.honoreeName).slice(0, 60) : '',
      faixas: faixas.slice(0, 2).map((_, i) => `/api/audio/proxy?orderId=${encodeURIComponent(pedido.id)}&faixa=${i}&v=${versao}`),
    },
  };
}

function exigeMusicaPaga(pedido, ctx) {
  if (!temAudio(pedido)) return [texto('Sua música ainda está sendo finalizada. Assim que ela ficar pronta, dá pra pedir ajuste por aqui.', MENU)];
  if (!(ctx ? ctx.liberado : pedidoEstaPago(pedido))) return [texto('O ajuste é pra música já paga, e seu pedido ainda está aguardando o pagamento. Quer resolver o pagamento primeiro?', [MENU[3], MENU[5]])];
  if (!pedido.lyrics) return [texto('Esse pedido precisa de um ajuste feito pela equipe. Toca aqui que eu te passo pra uma pessoa:', [MENU[5]])];
  return null;
}

function acaoRitmo(pedido, ctx, escolhido) {
  if (!escolhido) {
    const qual = escolherMusica(ctx, 'ritmo', 'Esse pedido tem duas músicas. Qual delas você quer mudar o ritmo?');
    if (qual) return qual;
  }
  const bloqueio = exigeMusicaPaga(pedido, ctx);
  if (bloqueio) return { mensagens: bloqueio };
  return {
    mensagens: [texto(`Bora! Pra qual ritmo você quer mudar? Cada ajuste custa ${reais(getPriceForSku(SKU_AJUSTE))} e ${letraPendente(pedido) ? 'já vai junto a mudança que você pediu na letra' : 'a letra continua a mesma'}.`, [
      ...ESTILOS.map((e) => ({ id: `estilo:${e}`, label: e })),
      { id: 'ritmo_outro', label: 'Outro ritmo' },
    ])],
  };
}

async function cobrarAjuste(pedido, ajuste, env, abertura, ctx) {
  // Um Pix de ajuste anterior já foi pago? Aplica esse em vez de cobrar de novo (09/12/2026: o
  // cliente pagou, a espera do chat acabou e ele pediu de novo — 3 Pix no mesmo pedido).
  if (ajustesParaConferir(pedido).length) {
    const conf = await conferirAjustesPendentes(pedido, env);
    if (conf.pagos.length) return acaoAjustePago(pedido.id, conf.pagos[0], env);
  }
  const r = await criarCobrancaAjuste(pedido, ajuste, env, { liberado: ctx?.liberado });
  if (!r.ok) {
    if (r.motivo === 'estilo_invalido') return { mensagens: [texto('Não entendi o ritmo. Escreve só o nome dele, tipo "sertanejo" ou "pagode".')], modo: 'ritmo' };
    return { mensagens: [texto('Tive um problema pra gerar o Pix do ajuste agora. Toca aqui que uma pessoa da equipe resolve com você:', [MENU[5]])] };
  }
  return {
    mensagens: [
      texto(`${abertura} É só pagar o Pix de ${reais(r.valor)} abaixo que eu mando gravar na hora:`),
      { tipo: 'pix', copiaECola: r.pixCopiaECola, valor: r.valor, txid: r.txid, titulo: 'Ajuste da música' },
      texto('Assim que o pagamento cair, eu começo sozinho e te mostro a nova versão aqui.'),
    ],
    aguardar: { tipo: 'pagamento', txid: r.txid, kind: 'ajuste' },
  };
}

/**
 * Troca de ritmo. `clima`: undefined = ainda não perguntou; 'manter' = fica o clima atual; outro
 * texto = clima novo. Pedido do Narciso (28/11/2026): ao mudar o ritmo, mostrar o clima atual da
 * música e perguntar se o cliente quer manter ou mudar — reggae "emocionante" e reggae "alegre"
 * são músicas bem diferentes.
 */
function acaoEstilo(pedido, estiloBruto, env, ctx, perguntar = false, clima = undefined) {
  const estilo = estiloDoCatalogo(limparEstilo(estiloBruto)) || limparEstilo(estiloBruto);
  if (perguntar) {
    const qual = escolherMusica(ctx, `estilo:${estilo}`, `Qual das duas músicas você quer em ${estilo}?`);
    if (qual) return qual;
  }
  const bloqueio = exigeMusicaPaga(pedido, ctx);
  if (bloqueio) return { mensagens: bloqueio };

  const climaAtual = String(pedido.musicMood || '').trim();
  if (clima === undefined) return perguntarClima(estilo, climaAtual);

  const climaNovo = clima && clima !== 'manter' ? climaDoCatalogo(limparEstilo(clima)) : '';
  const mudaClima = climaNovo && climaNovo.toLowerCase() !== climaAtual.toLowerCase();
  const junto = letraPendente(pedido);
  const noClima = mudaClima ? `, no clima *${climaNovo}*` : (climaAtual ? `, mantendo o clima *${climaAtual}*` : '');
  return cobrarAjuste(
    pedido,
    { tipo: 'ritmo', estilo, ...(mudaClima ? { clima: climaNovo } : {}) },
    env,
    `Fechado: vou gravar sua música em *${estilo}*${noClima}, ${junto ? `já com a mudança que você pediu na letra${junto.instrucao ? ` (“${junto.instrucao.slice(0, 80)}”)` : ''}` : 'com a mesma letra'}.`,
    ctx,
  );
}

/** Troca de quem canta: feminina, masculina ou dueto (24/12/2026). */
function acaoVoz(pedido, vozBruta, env, ctx) {
  const bloqueio = exigeMusicaPaga(pedido, ctx);
  if (bloqueio) return { mensagens: bloqueio };
  if (temVozClonada(pedido)) return acaoHumano(pedido, env, 'Quer trocar a voz de uma música feita com a voz clonada');
  const voz = limparVoz(vozBruta);
  if (!voz) {
    return { mensagens: [texto(`Qual voz você quer na sua música? Cada ajuste custa ${reais(getPriceForSku(SKU_AJUSTE))}.`, [
      { id: 'voz:feminina', label: 'Voz feminina' }, { id: 'voz:masculina', label: 'Voz masculina' }, { id: 'voz:dueto', label: 'Dueto' },
    ])] };
  }
  // O pedido já era com essa voz: se saiu outra, o erro é nosso e não se cobra.
  if (limparVoz(pedido.voiceType) === voz) return acaoHumano(pedido, env, `Pediu voz ${voz} e diz que saiu outra: conferir e refazer sem cobrar`);
  return cobrarAjuste(pedido, { tipo: 'voz', voz }, env,
    `Fechado: vou gravar sua música em *${voz === 'dueto' ? 'dueto' : `voz ${voz}`}*, no mesmo ritmo${letraPendente(pedido) ? ' e já com a mudança que você pediu na letra' : ' e com a mesma letra'}. Como é uma gravação nova, a melodia pode mudar um pouco.`, ctx);
}

function perguntarClima(estilo, climaAtual) {
  const outros = CLIMAS.filter((c) => c.toLowerCase() !== climaAtual.toLowerCase());
  const pergunta = climaAtual
    ? `Sua música hoje está no clima *${climaAtual}*. Em *${estilo}*, quer manter esse clima ou mudar?`
    : `E o clima da música em *${estilo}*? Escolhe um:`;
  return {
    mensagens: [texto(pergunta, [
      ...(climaAtual ? [{ id: `clima:${estilo}|manter`, label: `Manter ${climaAtual}` }] : []),
      ...outros.map((c) => ({ id: `clima:${estilo}|${c}`, label: c })),
    ])],
  };
}

function acaoLetra(pedido, ctx, escolhido) {
  if (!escolhido) {
    const qual = escolherMusica(ctx, 'letra', 'Esse pedido tem duas músicas. Qual letra você quer ajustar?');
    if (qual) return qual;
  }
  const bloqueio = exigeMusicaPaga(pedido, ctx);
  if (bloqueio) return { mensagens: bloqueio };
  return {
    mensagens: [texto('Beleza! Me conta o que você quer mudar na letra. Pode escrever ou mandar um áudio. Ex.: "troca Ana por Aninha" ou "fala que ele é o melhor pai do mundo".')],
    modo: 'letra',
  };
}

/** Reescreve uma letra aplicando o pedido do cliente. Devolve '' se a IA falhar. */
export async function reescreverLetra(base, instrucao, homenageado, env = {}) {
  const prompt = `Você é o compositor do estúdio. Abaixo está a letra atual de uma homenagem para ${homenageado || 'alguém especial'}.

O cliente pediu este ajuste: "${String(instrucao || '').slice(0, 800)}"

Reescreva a letra aplicando o pedido dele. Regras:
- Mantenha a estrutura de marcações ([Verse], [Chorus], etc.) e o idioma português do Brasil.
- Mude só o que o pedido exige; preserve o resto, inclusive os detalhes reais da história.
- Não invente fatos novos sobre as pessoas.
- Pronúncia ("fala o nome errado", "é Taísa, com acento no i"): a voz canta o que está ESCRITO. Reescreva o nome do jeito que soa, com o acento na sílaba forte (Taisa → Taísa), em TODAS as vezes que ele aparece, e não mude mais nada.
- Responda APENAS com a letra final, sem comentários.

LETRA ATUAL:
${String(base || '').slice(0, 6000)}`;
  try {
    return String((await runGeminiWithFailover(prompt, env)) || '').trim();
  } catch (err) {
    console.warn('[suporteChat] Falha ao reescrever a letra:', err?.message);
    return '';
  }
}

async function proporLetra(pedido, instrucao, env, ctx) {
  const bloqueio = exigeMusicaPaga(pedido, ctx);
  if (bloqueio) return { mensagens: bloqueio };
  const proposta = pedido.ajusteLetraProposta;
  const recente = proposta?.letra && Date.now() - Date.parse(proposta.criadoEm || 0) < VALIDADE_PROPOSTA_MS;
  const base = recente ? proposta.letra : pedido.lyrics;
  const pedidoTexto = String(instrucao || '').slice(0, 800);

  const letra = await reescreverLetra(base, pedidoTexto, pedido.honoreeName, env);
  if (letra.length < 40) {
    return { mensagens: [texto('Não consegui ajustar a letra agora. Tenta escrever de outro jeito, ou fala com uma pessoa da equipe:', [MENU[5]])], modo: 'letra' };
  }

  await updateOrder(pedido.id, { ajusteLetraProposta: { letra, instrucao: pedidoTexto, criadoEm: new Date().toISOString() } }, env);
  return {
    mensagens: [
      texto('Ajustei! Olha como ficou a letra:'),
      { tipo: 'letra', texto: letra.replace(/^\[[^\]]+\]\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim() },
      texto(`Se gostou, eu gravo a música nova com essa letra por ${reais(getPriceForSku(SKU_AJUSTE))}.`, [
        { id: 'letra_ok', label: `Pode gravar (${reais(getPriceForSku(SKU_AJUSTE))})` },
        { id: 'letra_mais', label: 'Quero mudar mais' },
        { id: 'letra_descartar', label: 'Deixa como está' },
      ]),
    ],
  };
}

function acaoLetraOk(pedido, env, ctx) {
  const bloqueio = exigeMusicaPaga(pedido, ctx);
  if (bloqueio) return { mensagens: bloqueio };
  return cobrarAjuste(pedido, { tipo: 'letra' }, env, 'Perfeito, vou gravar com a letra nova.', ctx);
}

/**
 * Cliente diz que pagou o ajuste (botão, texto ou comprovante): confere na Efí os Pix de ajuste em
 * aberto do pedido e aplica o que já caiu. Antes, passados os 6 min de espera do chat, o pagamento
 * só era visto se o webhook chegasse — e o cron pulava Pix de ajuste (09/12/2026).
 */
export async function acaoAjusteJaPaguei(pedido, env, deps = {}) {
  const conferir = deps.conferirAjustesPendentes || conferirAjustesPendentes;
  const conf = await conferir(pedido, env);
  if (conf.pagos.length) return acaoAjustePago(pedido.id, conf.pagos[0], env);
  const txid = conf.pendentes[0] || null;
  const contato = {
    tipo: 'whatsapp',
    url: await linkAtendente(pedido, env, `Olá! Paguei o ajuste da música do pedido ${pedido.orderNumber || pedido.id} e ainda não começou. Vou mandar o comprovante.`),
    titulo: 'Falar com o atendente no WhatsApp',
  };
  const abertura = conf.erro
    ? 'Não consegui falar com o banco agora. Vou continuar conferindo aqui e começo o ajuste assim que confirmar.'
    : 'Conferi agora direto no banco e o pagamento do ajuste ainda não apareceu. 😕 Se você pagou há pouco, pode levar alguns minutinhos: eu continuo conferindo aqui e começo sozinho assim que cair.';
  return {
    mensagens: [texto(abertura), texto('Se preferir, fala com o atendente e manda o comprovante. Seu pedido já vai junto na mensagem:'), contato],
    ...(txid ? { aguardar: { tipo: 'pagamento', txid, kind: 'ajuste' } } : {}),
  };
}

/** Depois que a página viu o Pix do ajuste aprovado. */
export async function acaoAjustePago(orderId, txid, env) {
  const pedido = await getOrder(orderId, env);
  const aplicado = (Array.isArray(pedido?.ajustesAplicados) ? pedido.ajustesAplicados : []).find((a) => a?.txid === txid);
  if (!aplicado) {
    return { mensagens: [texto('Recebendo a confirmação do banco…')], aguardar: { tipo: 'pagamento', txid, kind: 'ajuste' } };
  }
  if (!aplicado.ok) {
    return { mensagens: [texto('Recebi seu pagamento, mas tive um problema pra gravar a nova versão. Já avisei a equipe e ela vai resolver com você.', [MENU[5]])] };
  }
  return {
    mensagens: [
      texto('Pagamento confirmado! 🎉 Seu ajuste já foi solicitado e a nova versão está sendo gravada. Aguarde uns 5 minutinhos.'),
      texto('Se ficar aqui, eu te mostro a música assim que ficar pronta. Se preferir sair, depois de 5 minutinhos acesse o link do seu pedido (também te mandei no WhatsApp):'),
      { tipo: 'link', url: `/entrega?orderId=${encodeURIComponent(orderId)}`, titulo: 'Acompanhar meu pedido' },
    ],
    aguardar: { tipo: 'musica', assinatura: aplicado.assinaturaAntes || assinaturaAudio(pedido) },
  };
}

/** Polling da nova versão depois de um ajuste pago. */
export async function acaoNovaVersao(orderId, assinatura, env, deps = {}) {
  let pedido = await getOrder(orderId, env);
  if (!pedido) return { pronto: false };
  let gerando = String(pedido.productionStatus || '').toUpperCase().includes('GERANDO');
  // Enquanto grava, puxa o resultado direto do provedor, como o painel faz ao gerar (05/12/2026:
  // ajuste pago às 10:49 continuava "gravando" 2 h depois — o aviso da Kie não chegou e ninguém
  // perguntava por ele). A rota de status grava a música no pedido quando ela estiver pronta.
  if (gerando && pedido.sunoTaskId) {
    const puxar = deps.puxarResultado || puxarResultadoDaGeracao;
    if (await puxar(pedido, env)) {
      pedido = (await getOrder(orderId, env)) || pedido;
      gerando = String(pedido.productionStatus || '').toUpperCase().includes('GERANDO');
    }
  }
  const atual = assinaturaAudio(pedido);
  if (!atual || atual === assinatura || gerando) return { pronto: false, taskId: pedido.sunoTaskId || null };
  // Só é "nova versão" se o áudio do pedido veio da gravação que ESTE ajuste pediu (ou da nova
  // tentativa automática dela). Áudio que mudou por outro motivo (arquivamento, outra tarefa) não
  // pode ser mostrado como a versão ajustada (26/11/2026: o cliente ouviu a antiga como nova).
  const ajuste = (Array.isArray(pedido.ajustesAplicados) ? pedido.ajustesAplicados : [])
    .slice().reverse().find((a) => a?.ok && a.assinaturaAntes === assinatura);
  if (ajuste?.taskId && pedido.sunoTaskId && pedido.sunoTaskId !== ajuste.taskId) {
    const { resolveLatestTaskId } = await import('./suno.js');
    const ultima = await resolveLatestTaskId(ajuste.taskId, env).catch(() => ajuste.taskId);
    if (ultima !== pedido.sunoTaskId) return { pronto: false };
  }
  return {
    pronto: true,
    mensagens: [
      texto('Sua nova versão ficou pronta! 🎶 Ouve aqui:'),
      ...arquivosDoPedido(pedido, atual),
      texto('Gostou? Se quiser mais algum ajuste é só me chamar.', [{ id: 'gostei', label: 'Ficou perfeita!' }, MENU[0], MENU[1], MENU[5]]),
    ],
  };
}

/**
 * Música nova NÃO é feita pelo chat (decisão do Narciso, 28/11/2026): o cliente cria pela
 * plataforma. Com bônus grátis disponível, o link já abre a música bônus do pedido.
 */
export function acaoCriar(pedido = null) {
  if (pedido?.id && bonusDisponivel(pedido)) {
    return { mensagens: [
      texto('Boa notícia: você ainda tem 1 música bônus grátis nesse pedido! É só criar pelo site, por aqui:'),
      { tipo: 'link', url: `/criar?novo=1&origem=segunda_geracao&orderRef=${encodeURIComponent(pedido.id)}`, titulo: 'Criar minha música bônus' },
      MAIS_ALGO,
    ] };
  }
  return { mensagens: [
    texto('Bora fazer uma música nova! 🎶 É tudo pelo site: você conta a história, a gente escreve a letra e você ouve a prévia antes de pagar.'),
    { tipo: 'link', url: '/criar', titulo: 'Criar minha música' },
    MAIS_ALGO,
  ] };
}

/**
 * Polling da música nova criada pelo chat. Paga (bônus automático, Pacote Família) → entrega
 * completa; não paga → prévia na página da música (mesmo funil do site) + Pix aqui no chat.
 */
export async function acaoMusicaNovaPronta(orderId, env) {
  const pedido = await getOrder(orderId, env);
  if (!pedido || !temAudio(pedido)) return { pronto: false };
  if (String(pedido.productionStatus || '').toUpperCase().includes('GERANDO')) return { pronto: false };
  if (pedidoEstaPago(pedido)) {
    const b = await acaoBaixar(pedido, env, { comPagamento: false });
    return { pronto: true, mensagens: [texto('Sua música ficou pronta! 🎶'), ...b.mensagens] };
  }
  return { pronto: true, ...acaoPrevia(pedido, { pronta: true }) };
}

/** Nome e WhatsApp do pedido atual, para quem já é cliente não precisar digitar de novo. */
export function dadosDoCliente(pedido) {
  return { customerName: pedido?.customerName || '', customerPhone: String(pedido?.customerPhone || '').replace(/\D/g, '') };
}

/**
 * Conversa no WhatsApp com o chip da frota que atende este cliente (pedido do dono em 20/12/2026:
 * o atendimento vai para os chips, onde o robô resolve; o número ADM é só quando a IA não consegue).
 * Sem chip conectado, cai no ADM.
 */
async function linkDoChip(pedido, env) {
  return linkAtendente(pedido, env);
}

async function acaoHumano(pedido, env, motivo = '') {
  // Sem aviso no WhatsApp do dono (pedido dele em 20/12/2026): o cliente vai para o chip, onde o
  // robô atende e só passa para o ADM o que não resolver.
  void motivo;
  return {
    mensagens: [
      texto('Claro! Toca no botão abaixo pra falar com a gente no WhatsApp. Seu pedido já vai junto na mensagem.'),
      { tipo: 'whatsapp', url: await linkDoChip(pedido, env), titulo: 'Falar com a gente no WhatsApp' },
    ],
  };
}

// ---------- Texto livre ----------

// O Whisper "ouve" frases de legenda de vídeo em áudio mudo ou curtinho (achado 25/11/2026: um
// áudio de 2 s virou "Legendas pela comunidade do Amara.org"). Isso não é o cliente falando.
const ALUCINACOES = /amara\.org|legendas? pela comunidade|legenda(do)? por|obrigad[oa] por assistir|inscreva-se|ative o sininho|tchau,? tchau/i;

export function transcricaoValida(texto) {
  const t = String(texto || '').trim();
  return t.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 && !ALUCINACOES.test(t);
}

/**
 * O chat está esperando algo (Pix cair, música gravando) e o cliente escreve: a resposta é sobre
 * ISSO, não um menu do zero (achado 25/11/2026: "cadê, pedi pra mudar o ritmo" listou as músicas
 * antigas enquanto a nova ainda gravava).
 */
function respostaEnquantoEspera(pedido, aguardando, intencao) {
  if (intencao === 'FALAR_HUMANO') return null;
  if (aguardando.tipo === 'musica' || aguardando.tipo === 'musica_nova') {
    const estilo = aguardando.tipo === 'musica' && pedido.musicStyle ? ` em *${pedido.musicStyle}*` : '';
    const qual = aguardando.tipo === 'musica' ? `sua nova versão${estilo}` : 'sua música';
    return { mensagens: [texto(`Já tá gravando ${qual}! 🎙️ Costuma levar de 2 a 3 minutinhos. Assim que ficar pronta, ela aparece aqui sozinha, não precisa fazer nada.`, [MENU[5]])] };
  }
  if (aguardando.tipo === 'pagamento') {
    if (aguardando.kind === 'ajuste') {
      return { mensagens: [texto(`Ainda estou esperando o Pix do ajuste cair. Assim que o banco confirmar, eu começo a gravar sozinho. Se já pagou, é só aguardar uns instantes aqui.`, [{ id: 'ja_paguei_ajuste', label: 'Já paguei' }, MENU[5]])] };
    }
    if (intencao === 'PAGUEI_NAO_LIBEROU') return null;
    return { mensagens: [texto('Ainda estou esperando o pagamento do Pix cair. Assim que o banco confirmar, eu libero sua música aqui.', [{ id: 'ja_paguei', label: 'Já paguei' }, MENU[5]])] };
  }
  return null;
}

async function interpretarTexto(pedido, mensagem, modo, env, aguardando, ctx) {
  const msg = String(mensagem || '').trim().slice(0, 1000);
  if (!msg) return { mensagens: [] };
  if (modo === 'letra') return proporLetra(pedido, msg, env, ctx);
  if (modo === 'ritmo') return acaoEstilo(pedido, msg, env, ctx);

  // Vídeo e fotos: quem faz é o próprio cliente, na página do pedido (achado 25/11/2026:
  // "só quero tirar uma foto que ficou errado" virava pedido de música nova).
  if (/\b(foto|fotos|v[ií]deo|v[ií]deos|capa|imagem|imagens|slide|slideshow)\b/i.test(msg)) return acaoVideo(pedido, ctx, env);

  const { intencao, detalhe } = await classificarIntencao(msg, {
    numero: pedido.orderNumber, orderId: pedido.id, pago: pedidoEstaPago(pedido), temMusica: temAudio(pedido), estilo: pedido.musicStyle, clima: pedido.musicMood,
  }, env);

  if (aguardando) {
    const r = respostaEnquantoEspera(pedido, aguardando, intencao);
    if (r) return r;
  }

  switch (intencao) {
    case 'CADE_MINHA_MUSICA': return acaoBaixar(pedido, env, { ctx });
    case 'PAGUEI_NAO_LIBEROU': return acaoJaPaguei(pedido, env, ctx);
    // Pedido com bônus: pergunta antes em qual música (a instrução de letra é repetida depois).
    case 'AJUSTAR_LETRA': return (detalhe && ctx.grupo.filter(temAudio).length < 2) ? proporLetra(pedido, detalhe, env, ctx) : acaoLetra(pedido, ctx, false);
    case 'TROCAR_ESTILO': return detalhe ? acaoEstilo(pedido, detalhe, env, ctx, true) : acaoRitmo(pedido, ctx, false);
    case 'NOVO_PEDIDO': return acaoCriar(pedido);
    case 'FALAR_HUMANO': return acaoHumano(pedido, env, msg);
    case 'SAUDACAO': return { mensagens: [texto(`Oi${primeiroNome(pedido.customerName) ? `, ${primeiroNome(pedido.customerName)}` : ''}! Como posso te ajudar?`, MENU)] };
    default: return { mensagens: [texto('Hmm, não entendi muito bem. 😅 Escolhe uma das opções abaixo, ou toca em "Falar com atendente" que uma pessoa te ajuda.', MENU)] };
  }
}

/**
 * Despacha uma ação do chat. `entrada`: { acao, opcao?, texto?, modo? }.
 * @returns {Promise<{mensagens: object[], modo?: string, aguardar?: object, gerarPix?: object}>}
 */
export async function responderChat(pedido, entrada, env = {}) {
  const { acao, opcao } = entrada || {};
  // `escolhido`: a página já perguntou em qual música (principal ou bônus) e mudou para ela.
  const escolhido = Boolean(entrada?.escolhido);
  const ctx = await contextoDoPedido(pedido, env);
  if (acao === 'inicio') {
    // Mais de um pedido no número: quem volta pelo navegador (pedido lembrado, sem link) escolhe de
    // novo sobre qual quer falar; quem veio pelo link do pedido vê a saudação com a opção de trocar.
    const grupos = gruposDoNumero(ctx.lista);
    if (grupos.length > 1) {
      const lista = listaDePedidos(ctx.lista);
      if (entrada.listar) return { mensagens: [texto(`Oi${primeiroNome(pedido.customerName) ? `, ${primeiroNome(pedido.customerName)}` : ''}! Aqui é o suporte da NS Music.`), lista], escolherPedido: lista.opcoes };
      return { mensagens: saudacao(pedido, ctx), escolherPedido: lista.opcoes };
    }
    return { mensagens: saudacao(pedido, ctx) };
  }
  if (acao === 'texto') return interpretarTexto(pedido, entrada.texto, entrada.modo, env, entrada.aguardando || null, ctx);
  if (acao === 'comprovante') {
    if (!ctx.liberado || ajustesParaConferir(pedido).length) return acaoJaPaguei(pedido, env, ctx);
    // Foto mandada solta, fora do modo vídeo: se o vídeo está liberado, oferece montar aqui.
    if (await podeFazerVideoNoChat(pedido, ctx, env)) {
      return { mensagens: [texto('Recebi a imagem! Se é pro vídeo da homenagem, eu monto ele aqui com você. É só tocar abaixo e me mandar as fotos de novo, todas juntas.', [{ id: 'video_chat', label: 'Fazer meu vídeo por aqui' }, { id: 'menu', label: 'Era outra coisa' }])] };
    }
    return { mensagens: [texto('Recebi a imagem! Se ela é pra o vídeo da homenagem, as fotos são enviadas na página da sua música:'), { tipo: 'link', url: `/entrega?orderId=${encodeURIComponent(pedido.id)}`, titulo: 'Abrir a página da minha música' }, MAIS_ALGO] };
  }
  if (acao !== 'opcao') return { mensagens: [texto('Não entendi. Escolhe uma opção:', MENU)] };

  if (typeof opcao === 'string' && opcao.startsWith('estilo:')) return acaoEstilo(pedido, opcao.slice(7), env, ctx);
  if (typeof opcao === 'string' && opcao.startsWith('clima:')) {
    const [estiloEscolhido, climaEscolhido] = opcao.slice(6).split('|');
    return acaoEstilo(pedido, estiloEscolhido, env, ctx, false, climaEscolhido || 'manter');
  }
  if (typeof opcao === 'string' && opcao.startsWith('voz:')) return acaoVoz(pedido, opcao.slice(4), env, ctx);
  switch (opcao) {
    case 'ritmo': return acaoRitmo(pedido, ctx, escolhido);
    case 'ritmo_outro': return { mensagens: [texto('Escreve aqui o ritmo que você quer (ex.: MPB, rock, reggae, bachata…).')], modo: 'ritmo' };
    case 'letra': return acaoLetra(pedido, ctx, escolhido);
    case 'letra_mais': return acaoLetra(pedido, ctx, true);
    case 'letra_ok': return acaoLetraOk(pedido, env, ctx);
    case 'baixar': return acaoBaixar(pedido, env, { ctx });
    case 'pagamento': return acaoPagamento(pedido, env, ctx);
    case 'quero_completas': return acaoPagamento(pedido, env, ctx);
    case 'ja_paguei': return acaoJaPaguei(pedido, env, ctx);
    case 'ja_paguei_ajuste': return acaoAjusteJaPaguei(pedido, env);
    case 'criar':
    case 'criar_nova': return acaoCriar(pedido);
    case 'humano': return acaoHumano(pedido, env);
    case 'gostei': return { mensagens: [texto('Que bom que ficou do jeito que você queria! 💚'), ...agradecimento()] };
    case 'deu_certo': return { mensagens: [texto('Que bom que deu tudo certo! 💚'), ...agradecimento()] };
    case 'video_chat': return acaoVideoNoChat(pedido, ctx, env, escolhido);
    case 'letra_descartar':
      await updateOrder(pedido.id, { ajusteLetraProposta: null }, env);
      return { mensagens: [MAIS_ALGO] };
    case 'menu': return { mensagens: [MAIS_ALGO] };
    default: return { mensagens: [texto('Não entendi. Escolhe uma opção:', MENU)] };
  }
}

// ---------- Ferramentas do atendente com IA (src/lib/atendenteIA.js) ----------
//
// A IA escolhe O QUE fazer; quem faz são estas funções, as mesmas dos botões. Cobrança, conferência
// de pagamento e liberação continuam nelas — a IA não tem como pular nenhuma regra.

/** "principal" ou "bonus" → o pedido certo do grupo (só músicas com áudio). */
function musicaDoGrupo(ctx, qual) {
  const musicas = (ctx?.grupo || []).filter(temAudio);
  if (qual === 'bonus' && musicas.length > 1) return musicas[1];
  return musicas[0] || null;
}

/** Passo a passo para sair do navegador do WhatsApp, conforme o celular do cliente. */
export function ensinarNavegador({ dispositivo = '', urlAtual = '' } = {}) {
  if (dispositivo === 'ios') {
    return [
      texto('Isso acontece porque o link abriu dentro do WhatsApp, que às vezes não deixa ouvir nem baixar. No iPhone é rapidinho:\n\n1️⃣ Toque nos três pontinhos *⋯* (ou no ícone de compartilhar) no canto da tela\n2️⃣ Escolha *Abrir no Safari* (ou "Abrir no navegador")\n3️⃣ A página abre no Safari e aí é só tocar na música de novo'),
      texto('Conseguiu? Se não der certo, uma pessoa da equipe te ajuda.', [{ id: 'txt:Consegui!', label: 'Consegui!' }, MENU[5]]),
    ];
  }
  const msgs = [
    texto('Isso acontece porque o link abriu dentro do WhatsApp, que às vezes não deixa ouvir nem baixar. É só abrir no Chrome:\n\n1️⃣ Toque nos três pontinhos *⋮* no canto de cima da tela\n2️⃣ Escolha *Abrir no Chrome* (ou "Abrir no navegador")\n3️⃣ A página abre no Chrome e aí é só tocar na música de novo'),
  ];
  // Android: o link intent:// pede para o sistema abrir esta mesma página no navegador de verdade.
  if (/^https:\/\//.test(urlAtual)) {
    msgs.push({ tipo: 'link', url: `intent://${urlAtual.replace(/^https:\/\//, '')}#Intent;scheme=https;S.browser_fallback_url=${encodeURIComponent(urlAtual)};end`, titulo: 'Abrir no Chrome' });
  }
  msgs.push(texto('Conseguiu? Se não der certo, uma pessoa da equipe te ajuda.', [{ id: 'txt:Consegui!', label: 'Consegui!' }, MENU[5]]));
  return msgs;
}

export const FERRAMENTAS_COM_PEDIDO = new Set([
  'enviar_musicas', 'conferir_pagamento', 'pagar_pedido', 'trocar_ritmo', 'trocar_voz', 'ajustar_letra',
  'gravar_letra_ajustada', 'fazer_video', 'link_fotos', 'oferecer_bonus',
]);

/**
 * Executa uma ferramenta de AÇÃO e devolve o que mostrar ao cliente (mesmo formato de responderChat).
 * @returns {Promise<{mensagens: object[], modo?, aguardar?, gerarPix?, orderId?}|{erro: string}>}
 */
export async function executarFerramenta(nome, args = {}, { pedido = null, ctx = null, dispositivo = '', urlAtual = '' } = {}, env = {}) {
  if (FERRAMENTAS_COM_PEDIDO.has(nome) && !pedido) return { erro: 'sem_pedido_aberto' };
  const a = args && typeof args === 'object' ? args : {};

  switch (nome) {
    case 'enviar_musicas': return acaoBaixar(pedido, env, { ctx });
    case 'conferir_pagamento': return acaoJaPaguei(pedido, env, ctx);
    case 'pagar_pedido': return acaoPagamento(pedido, env, ctx);
    case 'fazer_video':
    case 'link_fotos': return acaoVideo(pedido, ctx, env);
    case 'oferecer_bonus': return acaoCriar(pedido);
    case 'trocar_ritmo':
    case 'trocar_voz':
    case 'ajustar_letra':
    case 'gravar_letra_ajustada': {
      const alvo = musicaDoGrupo(ctx, a.musica === 'bonus' ? 'bonus' : 'principal') || pedido;
      const ctxAlvo = alvo.id === pedido.id ? ctx : await contextoDoPedido(alvo, env);
      let r;
      if (nome === 'trocar_ritmo') {
        const estilo = limparEstilo(a.estilo);
        // Sem `clima` a ferramenta pergunta; "manter" ou um clima vão direto para o Pix.
        const clima = a.clima ? String(a.clima).trim() : undefined;
        r = estilo.length >= 3 ? await acaoEstilo(alvo, estilo, env, ctxAlvo, false, clima) : acaoRitmo(alvo, ctxAlvo, true);
      } else if (nome === 'trocar_voz') {
        r = await acaoVoz(alvo, a.voz, env, ctxAlvo);
      } else if (nome === 'ajustar_letra') {
        const instrucao = String(a.instrucao || '').trim();
        r = instrucao ? await proporLetra(alvo, instrucao, env, ctxAlvo) : acaoLetra(alvo, ctxAlvo, true);
      } else {
        r = await acaoLetraOk(alvo, env, ctxAlvo);
      }
      return { ...r, orderId: alvo.id };
    }
    case 'ensinar_navegador': return { mensagens: ensinarNavegador({ dispositivo, urlAtual }) };
    case 'chamar_atendente': {
      if (pedido) return acaoHumano(pedido, env, String(a.motivo || '').slice(0, 300));
      return { mensagens: [
        texto('Claro! Toca no botão abaixo pra falar com uma pessoa da equipe.'),
        { tipo: 'whatsapp', url: await linkAtendente(null, env), titulo: 'Falar com atendente no WhatsApp' },
      ] };
    }
    case 'agradecer_cliente': return { mensagens: agradecimento() };
    case 'mostrar_menu': return { mensagens: [texto(String(a.texto || 'Como posso te ajudar?').slice(0, 300), MENU)] };
    default: return { erro: 'ferramenta_desconhecida' };
  }
}

/** Resumo do pedido aberto para a IA (sem telefone nem e-mail). */
export function resumoParaIA(pedido, ctx) {
  if (!pedido) return 'Nenhum pedido aberto nesta conversa.';
  const musicas = (ctx?.grupo || [pedido]).filter(temAudio);
  const linhas = [
    `Pedido aberto: ${pedido.orderNumber || pedido.id} · cliente: ${pedido.customerName || '—'} · homenageado(a): ${pedido.honoreeName || '—'}`,
    `Situação: ${ctx?.liberado ?? pedidoEstaPago(pedido) ? 'PAGO (liberado)' : temAudio(pedido) ? 'música pronta, AGUARDANDO PAGAMENTO' : 'música EM PRODUÇÃO'}`,
    `Músicas prontas neste pedido: ${musicas.length === 0 ? 'nenhuma ainda' : musicas.map((m, i) => `${i === 0 ? 'principal' : 'bônus'} (${m.musicStyle || 'estilo não informado'}${m.honoreeName ? `, para ${m.honoreeName}` : ''})`).join(' e ')}`,
    `Tem letra: ${pedido.lyrics ? 'sim' : 'não'} · música bônus ainda disponível: ${bonusDisponivel(pedido) ? 'sim' : 'não'}`,
  ];
  const letra = letraPendente(pedido);
  if (letra) linhas.push(`LETRA NOVA preparada e ainda NÃO gravada (pedido do cliente: "${letra.instrucao}"). Se ele trocar o ritmo, ela vai junto na mesma gravação, por um ajuste só.`);
  return linhas.join('\n');
}
