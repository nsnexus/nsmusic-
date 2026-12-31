import { vozesDaLetra } from './dueto.js';
import { pagoNoLugar } from './pagoNoLugar.js';
import { comGeracaoRegistrada } from './origemVersao.js';
import { getOrder, updateOrder } from './supabaseDb.js';
import { findRecentOrderByPhone, findOrdersByPhone } from './orderLookup.js';
import { resolveDeliveryUrl, buildAudioDownloadLink } from './whatsappTemplates.js';
import { getChargeStatus } from './efi.js';
import { readEnvValue } from './envValue.js';
import { applyPaymentApproval } from './payments.js';
import { consultarCartao, ehCobrancaDeCartao } from './conferirCartao.js';
import { skuApprovesMusic } from './pricing.js';

// Ferramentas do atendente de WhatsApp: o que a IA pode REALMENTE fazer, em vez de só conversar.
//
// Motivo (pedido do dono do estúdio em 25/09/2026): "até agora não sinto confiança de usar ele pra
// nada". O agente só sabia coletar dados de pedido novo — não olhava quem estava falando nem
// resolvia nada. Na prática, a maior parte das mensagens é suporte de quem JÁ comprou: "paguei e
// não recebi", "cadê minha música", "quero mudar a letra".
//
// Cada função aqui é uma ação verificável, não uma resposta de texto. Regras que valem para todas:
//   - Nada é liberado por alegação do cliente. "Já paguei" dispara CONSULTA à Efí, nunca liberação
//     direta (regra 3 do CLAUDE.md e .claude/rules/payments.md).
//   - Retornam dados estruturados; quem escreve a mensagem é a camada de conversa.
//   - Nunca lançam: falha vira `{ ok: false, motivo }` para o agente responder algo honesto em vez
//     de quebrar a conversa.

/**
 * Quem é a pessoa do outro lado, e em que pé está o pedido dela.
 *
 * É a primeira coisa que o atendente precisa saber: sem isso ele responde no vácuo e pede dados que
 * já estão no banco.
 */
export async function carregarContextoDoCliente(phone, env = {}, { pedidoId = '' } = {}) {
  try {
    // `pedidoId`: o cliente já disse qual é o pedido (pelo código, ou o pedido foi feito com outro
    // número). Sem ele, vale o pedido mais recente do telefone.
    let pedido = null;
    if (pedidoId) {
      const { findOrderByIdOrNumber } = await import('./orderLookup.js');
      pedido = await findOrderByIdOrNumber(pedidoId, env).catch(() => null);
    }
    if (!pedido) pedido = await findRecentOrderByPhone(phone, env);
    if (!pedido) return { ok: true, temPedido: false };

    const pago = pedido.paymentStatus === 'PAGAMENTO_APROVADO' || pedido.paymentStatus === 'PAGO';
    const faixas = Array.isArray(pedido.audioFiles) ? pedido.audioFiles.filter(Boolean) : [];
    const temMusica = faixas.length > 0 || Boolean(pedido.audioUrl);

    return {
      ok: true,
      temPedido: true,
      pedido,
      resumo: {
        orderId: pedido.id,
        numero: pedido.orderNumber || null,
        cliente: pedido.customerName || null,
        homenageado: pedido.honoreeName || null,
        estilo: pedido.musicStyle || null,
        criadoEm: pedido.createdAt || null,
        pago,
        temMusica,
        totalFaixas: faixas.length,
        producao: pedido.productionStatus || null,
        temLetra: Boolean(pedido.lyrics),
        linkEntrega: resolveDeliveryUrl(pedido.id),
      },
    };
  } catch (err) {
    console.warn('[agentTools] Falha ao carregar contexto do cliente:', err.message);
    return { ok: false, motivo: 'falha_na_busca' };
  }
}

/**
 * "Já paguei e não liberou": consulta a cobrança no provedor AGORA (Pix na Efí, cartão na Stripe ou
 * InfinitePay) e aplica a aprovação se ela estiver
 * paga de verdade.
 *
 * Nunca acredita no cliente: quem decide é a resposta do provedor nesta mesma requisição. A
 * gravação passa por applyPaymentApproval, o ponto único de aprovação do projeto — o agente não
 * escreve paymentStatus por conta própria (C-09 / payments.md).
 */
export async function conferirPagamento(pedido, env = {}) {
  if (!pedido?.id) return { ok: false, motivo: 'sem_pedido' };

  const jaPago = pedido.paymentStatus === 'PAGAMENTO_APROVADO' || pedido.paymentStatus === 'PAGO';
  if (jaPago) {
    return { ok: true, estado: 'ja_estava_pago', linkEntrega: resolveDeliveryUrl(pedido.id) };
  }

  // Todas as cobranças que este pedido já gerou, da mais nova para a mais antiga.
  //
  // Trocar de faixa na escada de impacto gera uma cobrança NOVA e guarda a anterior em
  // previousPaymentIntentIds. O cliente costuma pagar o Pix que já estava aberto no celular — ou
  // seja, um txid antigo. Conferir só o atual responde "não pago" com o dinheiro na conta
  // (ver api/payments/create, que guarda o histórico justamente para isto).
  const anteriores = Array.isArray(pedido.previousPaymentIntentIds) ? pedido.previousPaymentIntentIds : [];
  // Abrir o cartão troca o paymentIntentId sem guardar o Pix anterior no histórico (e vice-versa).
  // O mapa de SKUs por cobrança tem todas; daqui só interessam as que pagam a MÚSICA.
  const skuPorCobranca = pedido.paymentIntentSkuByTxid || pedido.extras?.paymentIntentSkuByTxid || {};
  const registradas = Object.keys(skuPorCobranca).filter((id) => skuApprovesMusic(skuPorCobranca[id]));
  const cobrancas = [...new Set([pedido.paymentIntentId, ...anteriores, ...registradas].filter(Boolean).map(String))];
  if (cobrancas.length === 0) return { ok: true, estado: 'sem_cobranca' };

  const cartoes = cobrancas.filter(ehCobrancaDeCartao);
  const txids = cobrancas.filter((id) => !ehCobrancaDeCartao(id));

  try {
    // 1) Cartão. Falha de consulta fica anotada: sem olhar, ninguém diz ao cliente que não pagou.
    let cartao = '';
    let cartaoSemResposta = false;
    for (const id of cartoes.slice(0, 5)) {
      let c;
      try {
        // eslint-disable-next-line no-await-in-loop
        c = await consultarCartao(id, pedido, env);
      } catch (err) {
        console.warn('[agentTools] Consulta do cartão falhou:', err?.code || err?.status || err?.message);
        cartaoSemResposta = true;
        continue;
      }
      if (!c.pago) { if (!cartao) cartao = c.situacao; continue; }
      // eslint-disable-next-line no-await-in-loop
      const r = await applyPaymentApproval(pedido.id, id, c.pagamento, env);
      if (r?.applied) return { ok: true, estado: 'liberado_agora', linkEntrega: resolveDeliveryUrl(pedido.id) };
      if (r?.reason === 'already_processed') return { ok: true, estado: 'ja_estava_pago', linkEntrega: resolveDeliveryUrl(pedido.id) };
      console.warn(`[agentTools] Cartão pago, mas a aprovação não foi gravada: ${r?.reason}`);
      return { ok: false, motivo: 'aprovacao_nao_gravada' };
    }

    // 2) Pix.
    let pago = null;
    let ultimoStatus = '';
    let respondeu = 0;

    for (const candidato of txids.slice(0, 5)) {
      // eslint-disable-next-line no-await-in-loop
      const cobranca = await getChargeStatus(candidato, env).catch(() => null);
      if (!cobranca) continue; // esta consulta falhou; tenta a próxima cobrança
      respondeu++;
      const status = String(cobranca?.status || '').toUpperCase();
      if (!ultimoStatus) ultimoStatus = status;
      // CONCLUIDA é o status de pago na API Pix da Efí.
      if (status === 'CONCLUIDA') { pago = { txid: candidato, cobranca }; break; }
    }

    // Nenhuma consulta respondeu: a Efí está fora do ar ou o relay caiu. Isso NÃO é "não pago" —
    // dizer ao cliente que o pagamento não caiu quando ninguém conseguiu olhar é mentira, e some
    // com a única informação útil (que precisamos tentar de novo).
    if (!pago && (cartaoSemResposta || (respondeu === 0 && txids.length > 0))) {
      return { ok: false, motivo: 'consulta_indisponivel' };
    }

    if (!pago) {
      return { ok: true, estado: 'ainda_nao_pago', statusProvedor: ultimoStatus || 'desconhecido', cobrancasConferidas: respondeu, ...(cartao ? { cartao } : {}) };
    }

    const valor = Number(pago.cobranca?.valor?.original || pago.cobranca?.pix?.[0]?.valor || 0);
    const resultado = await applyPaymentApproval(pedido.id, pago.txid, {
      status: 'approved',
      transaction_amount: valor,
    }, env);

    return {
      ok: true,
      estado: resultado.applied ? 'liberado_agora' : 'ja_estava_pago',
      linkEntrega: resolveDeliveryUrl(pedido.id),
    };
  } catch (err) {
    console.warn('[agentTools] Falha ao conferir pagamento:', err.message);
    return { ok: false, motivo: 'consulta_indisponivel' };
  }
}

/**
 * Links para o cliente ouvir e baixar. O caso mais comum do suporte: a pessoa pagou, a música está
 * pronta, e só falta o link chegar até ela.
 */
/**
 * Todas as músicas PAGAS do cliente, com link de cada uma.
 *
 * Cliente que volta costuma ter mais de uma homenagem. Responder só sobre a última é entregar pela
 * metade — e é justamente quem já comprou várias vezes que merece a resposta completa.
 */
export async function listarMusicasPagas(phone, env = {}) {
  const pedidos = await findOrdersByPhone(phone, env, 10);

  const pagos = pedidos.filter((p) => {
    const pago = p.paymentStatus === 'PAGAMENTO_APROVADO' || p.paymentStatus === 'PAGO';
    const temAudio = (Array.isArray(p.audioFiles) && p.audioFiles.filter(Boolean).length > 0) || Boolean(p.audioUrl);
    return pago && temAudio;
  });

  return pagos.map((p) => ({
    orderId: p.id,
    numero: p.orderNumber || p.id,
    homenageado: p.honoreeName || '',
    criadoEm: p.createdAt || null,
    link: resolveDeliveryUrl(p.id),
  }));
}

/**
 * O cliente diz que pagou o pedido X, a Efí diz que X não foi pago — mas muitas vezes ele criou um
 * pedido NOVO pelo mesmo número e pagou esse (caso de 20/12/2026: "Para Genilson" não pago de 19/12,
 * "Para Théo" pago em 20/12). Devolve esse outro pedido pago (regra em pagoNoLugar.js), ou null.
 */
export async function outroPedidoPago(pedido, env = {}) {
  if (!pedido?.id || !pedido?.customerPhone) return null;
  try {
    return pagoNoLugar(pedido, await findOrdersByPhone(pedido.customerPhone, env, 10));
  } catch (e) {
    console.warn('[agentTools] Falha ao procurar outro pedido pago:', e?.message);
    return null;
  }
}

export function montarLinksDaMusica(pedido) {
  if (!pedido?.id) return { ok: false, motivo: 'sem_pedido' };

  const faixas = Array.isArray(pedido.audioFiles) && pedido.audioFiles.length
    ? pedido.audioFiles.filter(Boolean)
    : [pedido.audioUrl].filter(Boolean);

  if (faixas.length === 0) return { ok: true, temMusica: false, linkEntrega: resolveDeliveryUrl(pedido.id) };

  const nome = pedido.honoreeName ? String(pedido.honoreeName).replace(/[^\p{L}\p{N} _-]/gu, '').trim() : 'musica';
  const downloads = faixas.map((url, i) => buildAudioDownloadLink(url, `${nome || 'musica'}-versao-${i + 1}.mp3`));

  return {
    ok: true,
    temMusica: true,
    linkEntrega: resolveDeliveryUrl(pedido.id),
    downloads,
  };
}

/**
 * Ajuste de letra pedido pelo cliente.
 *
 * Só reescreve o texto e devolve para ele aprovar — NÃO regera música. Gerar áudio custa crédito e
 * o cliente frequentemente quer ver a letra antes; regerar direto queimaria dinheiro a cada pedido
 * de ajuste.
 */
/**
 * Letra comparável: sem marcações, pontuação e espaços, para saber se o ajuste mudou algo. O acento
 * CONTA: "Taisa" → "Taísa" muda a pronúncia, e já foi descartado como "nada mudou" (24/12/2026).
 */
export function letraComparavel(letra) {
  // Trocar só quem canta cada parte do dueto também é mudança.
  const vozes = vozesDaLetra(letra).join(' ');
  return `${String(letra || '').replace(/\[[^\]]*\]/g, ' ')} ${vozes}`
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function promptAjusteLetra({ homenageado, instrucao, letra, insistir = false }) {
  return `Você é o compositor do estúdio. Abaixo está a letra atual de uma homenagem para ${homenageado || 'alguém especial'}.

O cliente pediu este ajuste (escrito do jeito dele, no WhatsApp): "${instrucao}"

Primeiro entenda o que ele quer e depois reescreva a letra aplicando o pedido. Exemplos de como interpretar:
- "coloca no começo X" → a música passa a COMEÇAR com X (a primeira linha do primeiro verso traz X, adaptado para rimar e caber na melodia).
- "fala das crianças que chegaram" → acrescente versos sobre isso no ponto que fizer mais sentido.
- "tira a parte de X" → remova e reescreva para a estrofe continuar fazendo sentido.
- "troca o nome X por Y" → troque em toda a letra.

Regras:
- O pedido TEM que aparecer na letra nova. Devolver a mesma letra é proibido.
- Mantenha a estrutura de marcações ([Verso], [Refrão], etc.) e o português do Brasil.
- Dueto: marcas como [Verso 1 - Voz Feminina], [Verso 2 - Voz Masculina] e [Refrão - Juntos] dizem quem canta. Mantenha. Se o pedido for sobre quem canta cada parte, ajuste ou crie essas marcas em todas as seções (só essas três vozes, sempre no colchete, nunca entre parênteses) e acerte a concordância.
- Mude o que o pedido exige; preserve o resto, inclusive os detalhes reais da história.
- O que o cliente contou no pedido pode entrar na letra; fora isso, não invente fatos sobre as pessoas.
- Pronúncia ("fala o nome errado", "é Taísa, com acento no i"): a voz canta o que está ESCRITO. Reescreva o nome do jeito que soa, com o acento na sílaba forte (Taisa → Taísa), em TODAS as vezes que ele aparece, e não mude mais nada.
- Responda APENAS com a letra final, sem comentários.${insistir ? '\n\nATENÇÃO: uma tentativa anterior devolveu a letra igual, sem aplicar o pedido. Desta vez aplique o pedido de forma clara e visível.' : ''}

LETRA ATUAL:
${letra}`;
}

export async function ajustarLetra(pedido, instrucao, env = {}) {
  if (!pedido?.id || !pedido?.lyrics) return { ok: false, motivo: 'sem_letra' };
  if (!instrucao?.trim()) return { ok: false, motivo: 'sem_instrucao' };

  try {
    const { runGeminiWithFailover } = await import('./gemini.js');
    const antes = letraComparavel(pedido.lyrics);

    // Até 2 tentativas: se a IA devolver a mesma letra (aconteceu em 20/12/2026 com "coloca no
    // começo bora para 2027"), pede de novo deixando claro que o pedido não foi aplicado.
    let letra = '';
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const prompt = promptAjusteLetra({ homenageado: pedido.honoreeName, instrucao, letra: pedido.lyrics, insistir: tentativa > 0 });
      // eslint-disable-next-line no-await-in-loop
      const nova = String(await runGeminiWithFailover(prompt, env) || '').trim();
      if (!nova || nova.length < 40) continue;
      if (letraComparavel(nova) !== antes) { letra = nova; break; }
      console.warn('[agentTools] Ajuste de letra voltou igual; tentando de novo.');
    }
    if (!letra) return { ok: false, motivo: 'sem_mudanca' };

    await updateOrder(pedido.id, {
      lyrics: letra,
      lyricsAjustadaEm: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }, env);

    return { ok: true, letra };
  } catch (err) {
    console.warn('[agentTools] Falha ao ajustar letra:', err.message);
    return { ok: false, motivo: 'falha_na_ia' };
  }
}

import { numeroDoDono } from './ownerPhone.js';
export { numeroDoDono };

/**
 * Chama o dono quando a máquina não resolve.
 *
 * O caso que motivou isto (26/09/2026): o cliente afirma que pagou, a Efí responde que não há
 * pagamento, e aí não existe resposta automática correta — ou o dinheiro saiu e algo quebrou no
 * caminho, ou o cliente se confundiu. Nos dois casos quem resolve é uma pessoa, e ela precisa saber
 * ANTES do cliente reclamar de novo.
 *
 * Avisa UMA VEZ por pedido: o mesmo cliente insistindo não pode virar enxurrada no WhatsApp do dono.
 */
export async function avisarDono(pedido, motivo, env = {}) {
  if (!pedido?.id) return { ok: false, motivo: 'sem_pedido' };

  try {
    const { updateOrder } = await import('./supabaseDb.js');
    const { sendWApiTextMessage } = await import('./whatsapp.js');

    if (pedido.alertaDonoEnviadoEm) return { ok: true, estado: 'ja_avisado' };
    // Pagou outro pedido do mesmo número: não há nada para o dono conferir.
    if (await outroPedidoPago(pedido, env)) return { ok: true, estado: 'pago_em_outro_pedido' };

    const numero = pedido.orderNumber || pedido.id;
    const cliente = pedido.customerName || 'Cliente';
    const telefone = pedido.customerPhone || '(sem telefone)';

    const texto = `⚠️ *Pagamento para conferir*\n\n`
      + `Pedido: ${numero}\n`
      + `Cliente: ${cliente}\n`
      + `WhatsApp: ${telefone}\n`
      + `Situação: ${motivo}\n\n`
      + `O cliente diz que pagou, mas a Efí não confirma. Precisa de conferência manual.`;

    await sendWApiTextMessage(numeroDoDono(env), texto, env);
    await updateOrder(pedido.id, { alertaDonoEnviadoEm: new Date().toISOString() }, env).catch(() => {});

    return { ok: true, estado: 'avisado' };
  } catch (err) {
    console.warn('[agentTools] Falha ao avisar o dono:', err.message);
    return { ok: false, motivo: 'falha_no_envio' };
  }
}

// Quantas vezes o atendente pode regerar a música do mesmo pedido. Cada geração custa crédito na
// Kie.ai e acontece ANTES de qualquer pagamento — sem teto, um cliente insatisfeito em laço custa
// dinheiro real a cada mensagem.
export const MAX_REGERACOES_PELO_BOT = 2;

/**
 * Regera a música — por mudança de estilo, ou depois de a letra ser ajustada e aprovada.
 */
export async function regerarMusica(pedido, { novoEstilo = null, novoClima = null, novaVoz = null, pago = false, manterBatida = false, registro = null, cotaConferida = false } = {}, env = {}) {
  if (!pedido?.id) return { ok: false, motivo: 'sem_pedido' };

  // `pago`: ajuste cobrado (chat de suporte). O teto existe para regeração de graça; a paga
  // já cobre o custo da geração e não consome o limite.
  const jaRegerou = Number(pedido.regeracoesPeloBot) || 0;
  // `cotaConferida`: quem chamou já contou cada gravação do cliente (src/lib/ajusteAtendente.js).
  if (!pago && !cotaConferida && jaRegerou >= MAX_REGERACOES_PELO_BOT) {
    return { ok: false, motivo: 'limite_de_regeracoes' };
  }

  try {
    const { buildSunoPayload, estiloDoCatalogo, climaDoCatalogo } = await import('./sunoPayload.js');
    const { montarTagsSuno } = await import('./sunoStylePrompt.js');
    const { requestSunoGeneration, requestSunoCover } = await import('./suno.js');

    // "reggae" digitado no chat vira "Reggae" do catálogo (com a instrumentação certa).
    // Descrições livres ("gospel mais emocionante", "bachata lenta") ficam preservadas aqui e
    // são traduzidas para tags ricas em inglês via GPT em montarTagsSuno().
    const estilo = novoEstilo ? (estiloDoCatalogo(novoEstilo) || novoEstilo) : null;
    // Clima escolhido junto com o ritmo novo (o chat pergunta se mantém o atual ou troca).
    const clima = novoClima ? (climaDoCatalogo(novoClima) || novoClima) : null;
    if (estilo || clima || novaVoz) {
      await updateOrder(pedido.id, {
        ...(novaVoz ? { voiceType: novaVoz } : {}),
        ...(estilo ? { musicStyle: estilo } : {}),
        ...(clima ? { musicMood: clima } : {}),
        updatedAt: new Date().toISOString(),
      }, env);
    }

    // Relê o pedido para montar o payload com a letra/estilo já atualizados por este mesmo turno.
    const lido = (await getOrder(pedido.id, env)) || pedido;
    const atual = { ...lido, ...(estilo ? { musicStyle: estilo } : {}), ...(clima ? { musicMood: clima } : {}), ...(novaVoz ? { voiceType: novaVoz } : {}) };

    // Mudança de estilo/clima com texto livre passa pelo GPT para gerar as melhores tags em inglês
    // pra Suno; ajuste só de letra mantém as tags atuais para não mudar o arranjo nem gastar latência.
    const payload = (estilo || clima)
      ? await montarTagsSuno(atual, env)
      : buildSunoPayload(atual);
    // Só a voz muda: mantém as tags que gravaram a música atual, trocando apenas quem canta.
    if (novaVoz && !estilo && !clima && String(atual.sunoPrompt || '').trim()) {
      const { trocarVozNasTags } = await import('./vozTags.js');
      payload.tags = trocarVozNasTags(atual.sunoPrompt, novaVoz);
    }

    // O robô local (local-worker/suno-payload.js) usa o `sunoPrompt` guardado no pedido ANTES do
    // estilo — e ele fica gravado quando o pedido já foi regerado pelo painel. Sem trocar aqui, a
    // "nova versão em reggae" saía de novo no estilo antigo (relatado em 28/11/2026).
    if (estilo || clima || novaVoz) {
      await updateOrder(pedido.id, { sunoPrompt: payload.tags, updatedAt: new Date().toISOString() }, env);
    }
    // Ajuste só de letra: tenta regravar em cima do áudio atual (mesma batida). Voz clonada fica de
    // fora (usa outro endpoint) e, se o cover falhar, segue a geração normal.
    let resultado = null;
    const audioBase = atual.homenagemMusicaUrl || (Array.isArray(atual.audioFiles) ? atual.audioFiles.find(Boolean) : '') || atual.audioUrl || '';
    const vozClonada = Boolean(atual.isCustomVoice || atual.voiceType === 'minha_voz' || atual.extras?.isCustomVoice);
    // Voz nova também: o cover parte do áudio atual, com o cantor antigo.
    if (manterBatida && !estilo && !clima && !novaVoz && audioBase && !vozClonada) {
      const cover = await requestSunoCover({ orderId: pedido.id, prompt: payload.prompt, tags: payload.tags, uploadUrl: audioBase }, env);
      if (cover.ok) resultado = cover;
      else console.warn('[agentTools] Cover indisponível, gerando do zero:', cover.error);
    }
    if (!resultado) {
      resultado = await requestSunoGeneration({
        orderId: pedido.id,
        prompt: payload.prompt,
        tags: payload.tags,
      }, env);
    }

    if (!resultado.ok) return { ok: false, motivo: 'falha_na_geracao' };

    await updateOrder(pedido.id, {
      regeracoesPeloBot: pago ? jaRegerou : jaRegerou + 1,
      // Quem pediu e o que pediu, para o painel mostrar ao lado da versão (o ajuste pago tem registro próprio).
      ...(registro ? { geracoesRegistradas: comGeracaoRegistrada(lido, { por: 'bot', estilo, clima, ...registro, taskId: resultado.taskId }) } : {}),
      productionStatus: 'GERANDO_AUDIO',
      updatedAt: new Date().toISOString(),
    }, env);

    return { ok: true, taskId: resultado.taskId, estilo: estilo || atual.musicStyle || null, clima: clima || atual.musicMood || null };
  } catch (err) {
    console.warn('[agentTools] Falha ao regerar música:', err.message);
    return { ok: false, motivo: 'erro' };
  }
}
