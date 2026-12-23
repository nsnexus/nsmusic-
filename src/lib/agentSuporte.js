import { runJsonCompletion } from './gemini.js';
import { humanizarResposta } from './humanizarResposta.js';
import {
  carregarContextoDoCliente,
  conferirPagamento,
  montarLinksDaMusica,
  ajustarLetra,
  regerarMusica,
  avisarDono,
  listarMusicasPagas,
  outroPedidoPago,
} from './agentTools.js';

// Atendimento de quem JÁ tem pedido. É a metade que faltava no agente: ele só sabia coletar dados
// de pedido novo, então quem escrevia "paguei e não recebi" caía no vazio ou era tratado como
// cliente novo.
//
// Como funciona: identifica o cliente pelo telefone ANTES de responder qualquer coisa, classifica a
// intenção com o contexto real do pedido em mãos, executa a ação (consultar a Efí, montar o link,
// reescrever a letra, regerar a música) e só então escreve. A IA decide O QUE fazer; quem faz são
// as ferramentas de src/lib/agentTools.js, que são verificáveis.
//
// O que NUNCA é decidido por IA:
//   - liberar pedido: só a consulta à Efí decide (regra 3 do CLAUDE.md);
//   - preço, status ou acesso: nada disso vem de texto do cliente nem de inferência do modelo.

const INTENCOES = [
  'CADE_MINHA_MUSICA',   // pagou (ou acha que pagou) e quer o arquivo
  'NAO_CONSIGO_BAIXAR',  // tem a música mas o download não funciona
  'VER_LETRA',           // quer ver/ler/copiar a letra da música por escrito
  'VIDEO',               // quer fazer o vídeo ou não consegue mandar as fotos
  'PAGUEI_NAO_LIBEROU',  // diz que pagou e o site não liberou
  'AJUSTAR_LETRA',       // quer mudar algo na letra
  'TROCAR_ESTILO',       // quer outro estilo musical
  'NOVO_PEDIDO',         // quer fazer outra música
  'FALAR_HUMANO',        // quer pessoa
  'SAUDACAO',            // só cumprimentou, ainda não disse o que quer
  'OUTRO',               // qualquer outra coisa
];

// Página aberta dentro do WhatsApp não baixa arquivo nem manda foto direito — é o problema nº 1 de
// quem escreve para o suporte.
export const DICA_NAVEGADOR = 'Se a página abrir dentro do WhatsApp e não deixar baixar ou mandar foto, toca nos *3 pontinhos* lá em cima (no iPhone, no ícone da bússola 🧭) e escolhe *Abrir no navegador*.';

export function videoLiberado(p = {}) {
  return Boolean(p.hasVideoAccess || p.videoAddonPaid || p.paymentIntentSku === 'combo'
    || p.paymentIntentSku === 'video_addon' || p.addons?.wantsVideo || p.selectedPackage === 'combo' || p.includeVideo);
}

const PROMPT_CLASSIFICADOR = `Você classifica a intenção de UMA mensagem de WhatsApp de um cliente de um estúdio de músicas personalizadas.

Responda APENAS com JSON: {"intencao": "...", "detalhe": "..."}

Intenções possíveis:
- CADE_MINHA_MUSICA: quer receber/ouvir o áudio da música que já encomendou.
- NAO_CONSIGO_BAIXAR: diz que não consegue baixar, salvar ou que o download/arquivo não funciona.
- VER_LETRA: quer ver, ler, copiar ou receber A LETRA da música por escrito (sem pedir alteração).
- VIDEO: fala do vídeo/retrospectiva/slideshow: quer fazer, não consegue mandar as fotos, o vídeo não gerou.
- PAGUEI_NAO_LIBEROU: afirma ter pago e diz que não liberou / continua pedindo pagamento.
- AJUSTAR_LETRA: quer mudar, corrigir ou acrescentar algo NA LETRA.
- TROCAR_ESTILO: quer outro estilo/ritmo musical (sertanejo, pagode, gospel...).
- NOVO_PEDIDO: quer fazer uma música NOVA, além da que já tem.
- FALAR_HUMANO: pede atendente, pessoa, humano, ou está claramente irritado querendo suporte real.
- SAUDACAO: só cumprimentou ("oi", "boa tarde", "tudo bem?") sem dizer o que precisa.
- OUTRO: qualquer outra coisa.

Em "detalhe", quando for AJUSTAR_LETRA ou TROCAR_ESTILO, coloque exatamente o que o cliente pediu
(o ajuste desejado, ou o nome do estilo). Nos outros casos, use string vazia.`;

export async function classificarIntencao(mensagem, resumo, envVars) {
  const contexto = resumo
    ? `Contexto do cliente: pedido ${resumo.numero || resumo.orderId}, pago=${resumo.pago}, música pronta=${resumo.temMusica}, estilo=${resumo.estilo || '—'}.`
    : 'Contexto: este telefone não tem pedido registrado.';

  try {
    const json = await runJsonCompletion(
      PROMPT_CLASSIFICADOR,
      `${contexto}\n\nMensagem do cliente: "${mensagem}"`,
      envVars
    );
    const intencao = String(json?.intencao || '').toUpperCase();
    return {
      intencao: INTENCOES.includes(intencao) ? intencao : 'OUTRO',
      detalhe: String(json?.detalhe || '').trim(),
    };
  } catch (err) {
    console.warn('[agentSuporte] Falha ao classificar intenção:', err.message);
    return { intencao: 'OUTRO', detalhe: '' };
  }
}

/**
 * Tenta resolver a mensagem como ATENDIMENTO de um pedido existente.
 *
 * @returns {Promise<{atendido: boolean, resposta?: string, entregarHumano?: boolean}>}
 *   `atendido: false` significa "isto não é suporte de pedido existente" — quem chama segue com o
 *   fluxo normal de coleta de pedido novo.
 */
/** O cliente está dizendo que já pagou ("já fiz o pix", "paguei", "segue o comprovante"). */
export function falouQuePagou(texto) {
  const t = String(texto || '').toLowerCase();
  if (/n[ãa]o (paguei|consegui pagar|fiz o (pix|pagamento))|como (eu )?pago|onde (eu )?pago|quero pagar/.test(t)) return false;
  return /(j[áa] )?paguei|fiz o (pix|pagamento)|(efetuei|realizei|mandei|enviei) o (pix|pagamento)|pagamento (feito|realizado|efetuado)|(j[áa] )?(est[áa]|t[áa]) pago|comprovante|transferi/.test(t);
}

/** O cliente está pedindo a letra por escrito ("manda a letra", "quero ler a letra", "copiar a letra"). */
export function pediuLetra(texto) {
  const t = String(texto || '').toLowerCase();
  if (/(mud|alter|troc|corrig|ajust|reescrev|acrescent|tir|remov|errad|refaz|refazer)/.test(t)) return false;
  return /(manda|mandar|envia|enviar|passa|passar|mostra|mostrar|quero|queria|pode|consegue|ver|copiar|escreve|qual [ée]|cad[êe]).{0,30}\bletra\b|\bletra (por escrito|escrita|completa|da m[úu]sica)\b/.test(t);
}

export async function tentarAtenderSuporte(phone, mensagem, envVars = {}, { pedidoId = '', canal = '', historico = [], ajusteNoSite = false } = {}) {
  const contexto = await carregarContextoDoCliente(phone, envVars, { pedidoId });

  // Sem pedido no histórico não há o que atender: é cliente novo, segue o fluxo de coleta.
  if (!contexto.ok || !contexto.temPedido) return { atendido: false };

  const { pedido, resumo } = contexto;
  // Atalhos determinísticos economizam IA e evitam classificar errado pedidos claros.
  const { intencao, detalhe } = pediuLetra(mensagem)
    ? { intencao: 'VER_LETRA', detalhe: '' }
    : (falouQuePagou(mensagem)
      ? { intencao: 'PAGUEI_NAO_LIBEROU', detalhe: '' }
      : await classificarIntencao(mensagem, resumo, envVars));

  if (intencao === 'NOVO_PEDIDO') return { atendido: false };

  // AutoResponder (22/12/2026, decisão do dono): ajuste só no chat do site, e as músicas é ele quem
  // manda. Devolve para onde ir ANTES de mexer na letra ou regravar.
  if (ajusteNoSite) {
    if (intencao === 'AJUSTAR_LETRA' || intencao === 'TROCAR_ESTILO') return { atendido: true, opcao: 'ajuste', pedidoId: pedido.id };
    if (intencao === 'CADE_MINHA_MUSICA' || intencao === 'NAO_CONSIGO_BAIXAR') return { atendido: true, opcao: 'musicas', pedidoId: pedido.id };
  }

  if (intencao === 'VER_LETRA') {
    const letra = String(pedido.lyrics || '').trim().slice(0, 3500);
    if (!letra) {
      return {
        atendido: true,
        pedidoId: pedido.id,
        resposta: `Olhei seu pedido${resumo.numero ? ` (${resumo.numero})` : ''}, mas a letra ainda não está salva por aqui. Assim que finalizar, ela aparece nesta página:\n${resumo.linkEntrega}`,
      };
    }
    const titulo = resumo.homenageado ? ` da música de ${String(resumo.homenageado).trim()}` : '';
    return {
      atendido: true,
      pedidoId: pedido.id,
      resposta: `Claro! Aqui está a letra${titulo}:\n\n${letra}`,
    };
  }

  // Cliente que JÁ tem pedido só cumprimentou, ou disse algo que não classificamos.
  //
  // Antes isto caía no fluxo de coleta de pedido novo, cujo prompt manda fechar venda — então um
  // "oi" de quem já comprou virava "pra quem vai ser a música?" (relatado em 26/09/2026). Quem já é
  // cliente merece ser reconhecido e perguntado o que precisa, não abordado de novo.
  if (intencao === 'SAUDACAO' || intencao === 'OUTRO') {
    const nome = resumo.cliente ? String(resumo.cliente).split(' ')[0] : '';
    const emProducao = !resumo.temMusica;
    const respostaPadrao = emProducao
      ? `Oi${nome ? `, ${nome}` : ''}! Tudo bem? A música de ${resumo.homenageado || 'vocês'} ainda tá sendo finalizada aqui. Posso te ajudar em alguma coisa?`
      : `Oi${nome ? `, ${nome}` : ''}! Tudo bem? Como posso te ajudar${resumo.homenageado ? ` com a música de ${String(resumo.homenageado).trim()}` : ''}?`;

    // No canal de chip, responde naturalmente usando o histórico e os fatos reais do pedido
    // (sem menu numerado e sem repetir sempre a mesma frase pronta).
    if (canal === 'chip') {
      const temLetra = Boolean(String(pedido.lyrics || '').trim());
      const fatos = [
        `Cliente: ${resumo.cliente || 'não informado'}`,
        `Homenageado: ${resumo.homenageado || 'não informado'}`,
        `Pedido: ${resumo.numero || resumo.orderId}`,
        `Pago: ${resumo.pago ? 'sim' : 'não (ainda aguardando Pix)'}`,
        `Música pronta: ${resumo.temMusica ? 'sim' : 'não (ainda em produção)'}`,
        `Letra disponível no pedido: ${temLetra ? 'sim' : 'não'}`,
        `Vídeo liberado: ${videoLiberado(pedido) ? 'sim' : 'não'}`,
        `Carta liberada: ${pedido.hasCartaAccess || pedido.cartaAddonPaid ? 'sim' : 'não'}`,
        resumo.estilo ? `Estilo: ${resumo.estilo}` : '',
        `Link do pedido: ${resumo.linkEntrega}`,
      ].filter(Boolean).join('\n');

      const respostaNatural = await humanizarResposta({
        mensagemCliente: mensagem,
        objetivo: intencao === 'SAUDACAO'
          ? 'Cumprimente o cliente pelo nome de forma calorosa e natural (1 frase curta) e pergunte como pode ajudar com o pedido dele. Não mande menu numerado.'
          : 'Responda de forma natural, acolhedora e objetiva à mensagem do cliente usando os fatos acima. Não ofereça menu numerado. Se ele tiver alguma dúvida simples sobre o pedido, já responda direto.',
        fatos,
        historico,
        fallback: respostaPadrao,
        env: envVars,
      });

      const usouIa = respostaNatural !== respostaPadrao;
      return {
        atendido: true,
        // Só marca como genérico se caiu na frase padrão fixa (evita repetição infinita).
        generico: !usouIa,
        resposta: respostaNatural,
      };
    }

    return {
      atendido: true,
      // Resposta de "não entendi / só cumprimentou": nos chips ela não se repete (atendimentoChip.js).
      generico: true,
      resposta: respostaPadrao,
    };
  }

  if (intencao === 'FALAR_HUMANO') {
    return {
      atendido: true,
      entregarHumano: true,
      resposta: 'Claro! Vou te passar pra uma pessoa da equipe. 🙏',
    };
  }

  if (intencao === 'PAGUEI_NAO_LIBEROU') {
    const conferencia = await conferirPagamento(pedido, envVars);

    if (!conferencia.ok) {
      return {
        atendido: true,
        entregarHumano: true,
        resposta: 'Deixa eu conferir isso direitinho pra você — já vou verificar seu pagamento e te retorno por aqui. 🙏',
      };
    }

    if (conferencia.estado === 'liberado_agora') {
      return {
        atendido: true,
        resposta: `Confirmei seu pagamento agora e já liberei! 🎉\n\nSua música está aqui:\n${conferencia.linkEntrega}`,
      };
    }

    if (conferencia.estado === 'ja_estava_pago') {
      const links = montarLinksDaMusica(pedido);
      return {
        atendido: true,
        resposta: `Seu pagamento está confirmado sim! ✅\n\nSua música está aqui:\n${links.linkEntrega}`,
        // Nos chips, as músicas já vão em áudio na conversa (src/lib/atendimentoChip.js).
        anexarMusicas: 'audio',
      };
    }

    // Pagou um pedido novo pelo mesmo número (e não este): entrega o que foi pago.
    if (conferencia.estado === 'ainda_nao_pago' || conferencia.estado === 'sem_cobranca') {
      const outro = await outroPedidoPago(pedido, envVars);
      if (outro) {
        const links = montarLinksDaMusica(outro);
        return {
          atendido: true,
          resposta: `Achei seu pagamento! ✅ Ele caiu no pedido ${outro.orderNumber || outro.id}${outro.honoreeName ? ` (música de ${outro.honoreeName})` : ''}, que já está liberado.\n\nSua música está aqui:\n${links.linkEntrega}`,
          // Nos chips: passa a conversa para o pedido PAGO e manda as músicas em áudio dele.
          pedidoId: outro.id,
          anexarMusicas: 'audio',
          respostaAntesDosAudios: `Achei seu pagamento! ✅ Ele caiu no outro pedido que você fez${outro.honoreeName ? ` pra ${String(outro.honoreeName).trim()}` : ''}, e tá tudo liberado. Seguem suas músicas aqui 👇`,
        };
      }
    }

    // Nos chips (21/12/2026, decisão do dono): pede o comprovante. Ele vai para o dono conferir e o
    // dono libera respondendo ao robô — é o único caso em que o cliente chega até o dono.
    if (canal === 'chip' && (conferencia.estado === 'ainda_nao_pago' || conferencia.estado === 'sem_cobranca')) {
      return {
        atendido: true,
        pedirComprovante: true,
        pedidoId: pedido.id,
        resposta: 'Conferi agora direto no banco e o pagamento ainda não apareceu aqui. 😕\n\nMe manda aqui o *comprovante do Pix* (print ou PDF) que eu passo pra conferência e te aviso assim que liberar. 🙏',
      };
    }

    if (conferencia.estado === 'ainda_nao_pago') {
      // O cliente afirma que pagou e a Efí diz que não. Não existe resposta automática certa aqui:
      // ou o dinheiro saiu e algo quebrou no caminho, ou houve confusão. Chama gente (uma vez só
      // por pedido) em vez de deixar o cliente repetindo a mesma queixa no vazio.
      await avisarDono(pedido, `Efí retornou "${conferencia.statusProvedor || 'sem pagamento'}"`, envVars).catch(() => {});
      // NÃO pedir comprovante. Quem decide se o pagamento existe é a Efí, e ela acabou de ser
      // consultada — o print do cliente não mudaria a resposta, e prometer conferir um arquivo que
      // o bot não lê é prometer o que não vai acontecer (achado 26/09/2026).
      //
      // A liberação automática continua rodando: a reconciliação confere as cobranças a cada 5
      // minutos e, quando o pagamento cai, o próprio sistema manda a mensagem de aprovação. Por
      // isso "te aviso aqui" é verdade, não consolo.
      return {
        atendido: true,
        resposta: `Conferi agora direto no banco e o pagamento ainda não apareceu aqui. 😕\n\nSe você pagou faz pouco tempo, costuma levar alguns minutinhos pra compensar — e assim que cair eu te aviso por aqui mesmo, sem você precisar fazer nada.\n\nSe quiser conferir ou pagar de novo, é nesta página:\n${resumo.linkEntrega}`,
      };
    }

    // sem_cobranca: o pedido nunca chegou a gerar Pix.
    await avisarDono(pedido, 'pedido sem cobrança Pix registrada', envVars).catch(() => {});
    return {
      atendido: true,
      resposta: `Olhei aqui e ainda não encontrei um pagamento nesse pedido. Pode ser que a cobrança não tenha chegado a ser gerada.\n\nDá uma olhada nesta página, que ela mostra o Pix certinho:\n${resumo.linkEntrega}`,
    };
  }

  if (intencao === 'NAO_CONSIGO_BAIXAR') {
    const links = montarLinksDaMusica(pedido);
    if (!links.temMusica) {
      return { atendido: true, resposta: `A música ainda está sendo finalizada aqui no estúdio. 🎵 Assim que ficar pronta ela aparece nesta página:\n${resumo.linkEntrega}` };
    }
    if (!resumo.pago) {
      return { atendido: true, resposta: `O download libera assim que o pagamento cai. 💚 Dá pra ouvir a prévia e pagar o Pix nesta página:\n${links.linkEntrega}` };
    }
    const baixar = links.downloads.map((l, i) => `Versão ${i + 1}: ${l}`).join('\n');
    return {
      atendido: true,
      resposta: `Poxa, vamos resolver! 🙌 Tenta por estes links, que baixam o MP3 direto:\n\n${baixar}\n\n${DICA_NAVEGADOR}`,
      // Nos chips: em vez dos links, a música vai como arquivo na própria conversa.
      respostaComAnexo: 'Poxa, vamos resolver! 🙌 Te mando os arquivos aqui mesmo no WhatsApp, aí é só tocar e salvar no celular.',
      anexarMusicas: 'documento',
    };
  }

  if (intencao === 'VIDEO') {
    if (!resumo.pago) {
      return { atendido: true, resposta: `O vídeo fica disponível depois que a música é liberada no Pix. 💚 É tudo nesta página:\n${resumo.linkEntrega}` };
    }
    const comVideo = videoLiberado(pedido);
    return {
      atendido: true,
      resposta: comVideo
        ? `O vídeo já tá liberado pra você! 🎬 É só abrir a página do pedido, tocar em *Vídeo* e mandar de 1 a 20 fotos:\n${resumo.linkEntrega}\n\n${DICA_NAVEGADOR}`
        : `Dá pra transformar a música num vídeo com as fotos de ${resumo.homenageado || 'quem você homenageou'} por R$ 6,90. 🎬 É na página do pedido:\n${resumo.linkEntrega}\n\n${DICA_NAVEGADOR}`,
    };
  }

  if (intencao === 'CADE_MINHA_MUSICA') {
    // Cliente que volta costuma ter mais de uma homenagem. Responder só sobre a última é entregar
    // pela metade — e é justamente quem comprou várias vezes que merece a resposta completa
    // (pedido do dono do estúdio em 26/09/2026).
    const pagas = await listarMusicasPagas(phone, envVars).catch(() => []);

    if (pagas.length > 1) {
      const lista = pagas
        .map((m) => `• ${m.homenageado ? `*${m.homenageado}*` : `Pedido ${m.numero}`}: ${m.link}`)
        .join('\n');

      return {
        atendido: true,
        resposta: `Achei ${pagas.length} músicas suas aqui! 🎶\n\n${lista}\n\nÉ só abrir a que você quer ouvir ou baixar. Precisa de mais alguma coisa?`,
      };
    }

    const links = montarLinksDaMusica(pedido);

    if (!links.temMusica) {
      return {
        atendido: true,
        resposta: `Achei seu pedido aqui! A música ainda está sendo finalizada no estúdio. 🎵\n\nAssim que ficar pronta ela aparece nesta página:\n${resumo.linkEntrega}`,
      };
    }

    if (!resumo.pago) {
      return {
        atendido: true,
        resposta: `Sua música está pronta! 🎶 Você pode ouvir a prévia aqui:\n${links.linkEntrega}\n\nO download completo libera assim que o pagamento for confirmado. 💚`,
      };
    }

    const baixar = links.downloads.map((l, i) => `Versão ${i + 1}: ${l}`).join('\n');
    return {
      atendido: true,
      resposta: `Aqui está sua música! 🎶\n\n${baixar}\n\nE a página completa fica aqui:\n${links.linkEntrega}`,
      respostaComAnexo: `Aqui estão as músicas${resumo.homenageado ? ` de ${resumo.homenageado}` : ''}! 🎶 Seguem em áudio aqui embaixo, e o seu pedido completo fica neste link: ${links.linkEntrega}`,
      anexarMusicas: 'audio',
    };
  }

  if (intencao === 'AJUSTAR_LETRA') {
    if (!resumo.temLetra) return { atendido: false };

    // A mensagem inteira do cliente vai junto: o "detalhe" do classificador às vezes perde o
    // "onde" ("coloca no começo ...").
    const instrucao = detalhe && !mensagem.toLowerCase().includes(detalhe.toLowerCase()) ? `${mensagem} (${detalhe})` : mensagem;
    const ajuste = await ajustarLetra(pedido, instrucao, envVars);
    if (!ajuste.ok && ajuste.motivo === 'sem_mudanca') {
      return {
        atendido: true,
        resposta: 'Não consegui encaixar esse pedido do jeito certo. 😕 Me manda a frase exatamente como você quer e em que parte da música (começo, refrão ou final), que eu ajusto.',
      };
    }
    if (!ajuste.ok) {
      return {
        atendido: true,
        entregarHumano: true,
        resposta: 'Quero muito acertar essa letra com você — vou chamar aqui pra ajustarmos juntos. 🙏',
      };
    }

    return {
      atendido: true,
      resposta: `Ajustei a letra do seu jeito! Olha como ficou:\n\n${ajuste.letra}\n\nSe gostou, me responde *pode gravar* que eu já mando pro estúdio. Se quiser mudar mais alguma coisa, é só me dizer. 💚`,
      // Quem atende pelos chips da frota guarda isto para tratar o "pode gravar" seguinte.
      aguardando: 'gravar_letra',
      pedidoDoCliente: String(instrucao).slice(0, 600),
    };
  }

  if (intencao === 'TROCAR_ESTILO') {
    const estilo = detalhe || '';
    if (!estilo) {
      return {
        atendido: true,
        resposta: 'Claro, posso trocar o estilo! Me diz qual você quer: sertanejo, MPB, pop, gospel, pagode, forró, rock...?',
      };
    }

    const nova = await regerarMusica(pedido, { novoEstilo: estilo, registro: { tipo: 'ritmo', pedido: mensagem } }, envVars);

    if (!nova.ok && nova.motivo === 'limite_de_regeracoes') {
      return {
        atendido: true,
        entregarHumano: true,
        resposta: 'Essa música já foi refeita algumas vezes por aqui — vou chamar uma pessoa da equipe pra cuidar disso com você, assim a gente acerta de vez. 🙏',
      };
    }

    if (!nova.ok) {
      return {
        atendido: true,
        entregarHumano: true,
        resposta: 'Tive um problema pra regravar agora — já chamei a equipe pra resolver isso pra você. 🙏',
      };
    }

    return {
      atendido: true,
      resposta: `Mandei regravar em *${estilo}*! 🎙️ Leva uns 2 a 3 minutinhos.\n\nEla vai aparecer aqui assim que ficar pronta:\n${resumo.linkEntrega}`,
    };
  }

  return { atendido: false };
}
