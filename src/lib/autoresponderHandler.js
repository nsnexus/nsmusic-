// Handler do AutoResponder for WA (Android Web Server / Webhook).
// Reaproveita o mesmo cérebro do suporte dos chips (busca de pedido, Efí, ajuste de letra,
// troca de ritmo, memória de conversa e resposta humanizada) e devolve `{ replies: [{ message }] }`.
// Como o AutoResponder responde direto pela notificação do app do WhatsApp:
//   - zero Evolution / zero risco de desconexão;
//   - só responde quem chamou primeiro (texto + links diretos, sem anexos).

import { tentarAtenderSuporte, classificarIntencao, DICA_NAVEGADOR } from './agentSuporte.js';
import { carregarContextoDoCliente, regerarMusica, montarLinksDaMusica } from './agentTools.js';
import { findOrderByIdOrNumber, findOrdersByPhone } from './orderLookup.js';
import {
  referenciaDePedido,
  acharPedidoInformado,
  preferirPedidoPago,
  confirmaGravar,
  ehAgradecimento,
  ehSoConfirmacao,
  respostaAgradecimento,
  AJUSTE_PAGO,
} from './atendimentoChip.js';
import { isAgentPausedForPhone, pauseAgentForPhone } from './whatsappAgent.js';
import { telefoneCanonico } from './frotaWhatsapp.js';
import { conferirAjustesPendentes } from './ajustePago.js';
import { getSupabaseEdge } from './supabase-edge.js';
import { acrescentarAoHistorico, humanizarResposta } from './humanizarResposta.js';
import { resolveCriarUrl } from './whatsapp.js';
import { variar } from './humanizar.js';

const VALIDADE_ESPERA_MS = 2 * 60 * 60 * 1000;
const INTERVALO_AGRADECIMENTO_MS = 6 * 60 * 60 * 1000;

function pedidoPago(p) {
  return ['PAGAMENTO_APROVADO', 'PAGO'].includes(String(p?.paymentStatus || ''));
}

function chaveConversa(telefone) {
  return `autoresponder_conversa_${telefoneCanonico(telefone) || String(telefone).replace(/\D/g, '')}`;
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

function montarTextoPedido(pedido) {
  const pago = pedidoPago(pedido);
  const links = montarLinksDaMusica(pedido);
  const quem = pedido.honoreeName || 'sua homenagem';
  if (!links.temMusica) {
    return `Achei seu pedido! A música de ${quem} ainda está sendo finalizada no estúdio. 🎵 Assim que ficar pronta ela aparece aqui:\n${links.linkEntrega}`;
  }
  if (!pago) {
    return `Achei! A música de ${quem} já está pronta. 🎧 Você pode ouvir a prévia aqui:\n${links.linkEntrega}\n\nSe quiser ajustar a letra ou o ritmo antes de pagar, é só me falar.`;
  }
  const baixar = links.downloads.map((l, i) => `Versão ${i + 1}: ${l}`).join('\n');
  return `Aqui estão suas músicas de ${quem}! 🎶\n\n${baixar}\n\nA página completa do pedido (com vídeo e mais) fica aqui:\n${links.linkEntrega}\n\n${DICA_NAVEGADOR}`;
}

export async function processarAutoResponder(body, env = {}) {
  const { telefone, message, isGroup, isTestMessage } = lerPayloadAutoResponder(body);
  if (isGroup || !message) return { replies: [] };
  // O mesmo celular pode ter o WhatsApp pessoal do dono: só o Business é atendido (22/12/2026).
  if (!isTestMessage && String(body?.messengerPackageName || '').trim() === 'com.whatsapp') return { replies: [] };
  if (isTestMessage) {
    return { replies: [{ message: 'Conexão com o servidor da NS Music funcionando! 🎵' }] };
  }
  if (!telefone) {
    // Contato salvo com nome na agenda (o Android não mandou o número): se mandou código NS-..., ainda dá para atender.
    const midia = tipoDeMidia(message);
    if (midia === 'figurinha' || ehSoConfirmacao(message)) return { replies: [] };
    if (midia === 'audio') return { replies: [{ message: PEDE_TEXTO }] };
    // Aceita o código OU o telefone usado no site: é o que a mensagem abaixo pede.
    const informado = await preferirPedidoPago(await acharPedidoInformado(message, env), env);
    if (informado) return { replies: [{ message: montarTextoPedido(informado) }] };
    const digitos = message.replace(/\D/g, '');
    const ref = referenciaDePedido(message) || (digitos.length >= 10 && digitos.length <= 13);
    if (!ref) {
      return {
        replies: [{
          message: 'Oi! Aqui é da NS Music. 🎵 Não consegui identificar seu pedido por este contato. Me manda o *código do pedido* (começa com NS-) ou o *número de WhatsApp* que você usou no site, ou acesse:\nhttps://nsmusic.ia.br/suporte',
        }],
      };
    }
    return { replies: [{ message: 'Não achei pedido com esse código ou número. 😕 Confere se está certinho ou acessa https://nsmusic.ia.br/suporte' }] };
  }

  if (await isAgentPausedForPhone(telefone, env)) return { replies: [] };

  const supabase = getSupabaseEdge(env);
  const chave = chaveConversa(telefone);
  const conversa = await lerConversa(supabase, chave);
  const historicoComCliente = acrescentarAoHistorico(conversa.historico, 'cliente', message);

  const responder = async (texto, extra = {}) => {
    await gravarConversa(supabase, chave, {
      ...(extra.pedidoId ?? conversa.pedidoId ? { pedidoId: extra.pedidoId ?? conversa.pedidoId } : {}),
      ...(extra.aguardando ? { aguardando: extra.aguardando, em: new Date().toISOString() } : {}),
      ...(extra.pendente ? { pendente: extra.pendente } : {}),
      ...(typeof extra.tentativasPedido === 'number' ? { tentativasPedido: extra.tentativasPedido } : {}),
      ...(extra.pedidoDoCliente ? { pedidoDoCliente: extra.pedidoDoCliente } : {}),
      ...(extra.agradeceuEm ? { agradeceuEm: extra.agradeceuEm } : {}),
      ...(extra.genericoEm ? { genericoEm: extra.genericoEm } : {}),
      historico: acrescentarAoHistorico(historicoComCliente, 'atendente', texto),
    });
    return { replies: [{ message: texto }] };
  };

  const midia = tipoDeMidia(message);
  if (midia === 'figurinha') return { replies: [] };
  if (midia === 'audio') return responder(PEDE_TEXTO, conversa.aguardando ? { aguardando: conversa.aguardando } : {});
  if (midia === 'arquivo') {
    if (String(conversa.aguardando || '').startsWith('comprovante')) {
      // O arquivo não chega ao servidor: só quem está com o celular consegue ver. Nada é liberado aqui.
      await pauseAgentForPhone(telefone, env);
      return responder('Recebi! 🙏 Vou passar pra equipe conferir e te respondem por aqui mesmo.');
    }
    return responder('Recebi seu arquivo, mas por aqui eu não consigo abrir. 😕 Se for foto pro vídeo, é só colocar na página do seu pedido. Se for comprovante, me escreve *já paguei* que eu confiro.');
  }

  // "ok", "👍", "kkk": fica em silêncio como gente de verdade.
  if (!conversa.aguardando && ehSoConfirmacao(message)) return { replies: [] };

  // "pode gravar" depois de a IA mostrar a letra ajustada.
  const esperandoGravar = conversa.aguardando === 'gravar_letra'
    && Date.now() - Date.parse(conversa.em || '') < VALIDADE_ESPERA_MS;
  if (esperandoGravar && confirmaGravar(message)) {
    const pedidoIdAlvo = conversa.pedidoId || '';
    const contexto = await carregarContextoDoCliente(telefone, env, { pedidoId: pedidoIdAlvo });
    if (contexto?.ok && contexto.temPedido) {
      const nova = await regerarMusica(contexto.pedido, { manterBatida: true, registro: { tipo: 'letra', pedido: conversa.pedidoDoCliente || null } }, env);
      if (nova.ok) {
        return responder(variar([
          `Mandei pro estúdio! 🎙️ Leva uns 2 a 3 minutinhos.\n\nA versão nova aparece aqui assim que ficar pronta:\n${contexto.resumo.linkEntrega}`,
          `Fechado, já foi pro estúdio! 🎙️ Em uns 2 ou 3 minutos ela fica pronta aqui:\n${contexto.resumo.linkEntrega}`,
        ]), { pedidoId: contexto.pedido.id });
      }
    }
    await pauseAgentForPhone(telefone, env);
    return responder('Vou deixar alguém da nossa equipe finalizar esse ajuste com você por aqui, tá? 🙏');
  }

  // Estava esperando o código do pedido ou o número usado no site.
  if (conversa.aguardando === 'pedido' && Date.now() - Date.parse(conversa.em || '') < VALIDADE_ESPERA_MS) {
    const achado = await acharPedidoInformado(message, env);
    if (achado) {
      const pago = await preferirPedidoPago(achado, env);
      return responder(montarTextoPedido(pago), { pedidoId: pago.id });
    }
  }

  // "Paguei o ajuste e ainda não começou": confere no banco antes de responder.
  if (AJUSTE_PAGO.test(message)) {
    const ref = referenciaDePedido(message);
    const pedido = (ref ? await findOrderByIdOrNumber(ref, env).catch(() => null) : null)
      || (conversa.pedidoId ? await findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null) : null)
      || (await findOrdersByPhone(telefone, env, 3).catch(() => []))[0];
    if (pedido && pedidoPago(pedido)) {
      const conf = await conferirAjustesPendentes(pedido, env).catch(() => ({ pagos: [], pendentes: [], erro: true }));
      if (conf.pagos.length) {
        return responder(`Confirmei o pagamento do ajuste! 🎉 A versão nova está sendo gravada, leva uns 5 minutinhos. Ela aparece aqui:\n${montarLinksDaMusica(pedido).linkEntrega}`, { pedidoId: pedido.id });
      }
      return responder(
        conf.pendentes.length
          ? 'Conferi agora no banco e o pagamento desse ajuste ainda não apareceu. 😕 Se acabou de pagar, aguarda uns minutinhos ou manda o comprovante aqui pra equipe conferir.'
          : 'Vou conferir esse ajuste pra você. 🙏 Manda o comprovante aqui que a equipe já olha.',
        { pedidoId: pedido.id, aguardando: 'comprovante_ajuste' }
      );
    }
  }

  // Agradecimento (uma vez só a cada 6 h).
  if (ehAgradecimento(message)) {
    if (conversa.agradeceuEm && Date.now() - Date.parse(conversa.agradeceuEm) < INTERVALO_AGRADECIMENTO_MS) {
      return { replies: [] };
    }
    const pedido = conversa.pedidoId
      ? await findOrderByIdOrNumber(conversa.pedidoId, env).catch(() => null)
      : (await findOrdersByPhone(telefone, env, 1).catch(() => []))[0];
    const nome = String(pedido?.customerName || '').trim().split(/\s+/)[0];
    return responder(respostaAgradecimento(nome, pedido?.honoreeName || ''), {
      pedidoId: pedido?.id || conversa.pedidoId || '',
      agradeceuEm: new Date().toISOString(),
    });
  }

  // Veio com código NS-... na mensagem: entrega direto sobre aquele pedido.
  const ref = referenciaDePedido(message);
  if (ref) {
    const achado = await preferirPedidoPago(await findOrderByIdOrNumber(ref, env).catch(() => null), env);
    if (achado) {
      return responder(montarTextoPedido(achado), { pedidoId: achado.id });
    }
  }

  // Atendimento principal com IA + histórico (reutiliza agentSuporte).
  const suporte = await tentarAtenderSuporte(telefone, message, env, {
    pedidoId: conversa.pedidoId || '',
    canal: 'chip',
    historico: conversa.historico || [],
  });

  if (suporte.atendido) {
    if (suporte.entregarHumano) {
      await pauseAgentForPhone(telefone, env);
      return responder(variar([
        'Isso eu vou passar pra uma pessoa da nossa equipe resolver com você. 🙏 Já já te respondem aqui mesmo.',
        'Vou chamar alguém da equipe pra te ajudar com isso, tá? 🙏 Te respondem aqui nesta conversa.',
      ]));
    }
    if (suporte.generico && conversa.genericoEm && Date.now() - Date.parse(conversa.genericoEm) < VALIDADE_ESPERA_MS) {
      return { replies: [] };
    }
    return responder(suporte.resposta, {
      pedidoId: suporte.pedidoId || conversa.pedidoId || '',
      ...(suporte.pedirComprovante ? { aguardando: 'comprovante' } : {}),
      ...(suporte.aguardando ? { aguardando: suporte.aguardando } : {}),
      ...(suporte.pedidoDoCliente ? { pedidoDoCliente: suporte.pedidoDoCliente } : {}),
      ...(suporte.generico ? { genericoEm: new Date().toISOString() } : {}),
    });
  }

  // Sem pedido neste número.
  const { intencao } = await classificarIntencao(message, null, env).catch(() => ({ intencao: 'OUTRO' }));
  if (intencao === 'NOVO_PEDIDO') {
    return responder(`Que legal! 🎶 Você cria a sua música rapidinho por aqui: ${resolveCriarUrl()}\n\nÉ só contar a história, escolher o estilo e em uns 3 minutinhos ela fica pronta. Qualquer dúvida me chama!`);
  }

  const tentativas = Number(conversa.tentativasPedido) || 0;
  if (tentativas < 2) {
    const fallback = tentativas === 0
      ? 'Poxa, vamos resolver isso! 🙏 Só não achei seu pedido por este número — às vezes ele foi feito com outro WhatsApp.\n\nMe manda o *código do pedido* (começa com NS-) ou o *número de WhatsApp* que você usou no site, que eu já procuro aqui.'
      : 'Ainda não consegui achar. 😕 Confere o código do pedido (começa com NS-) ou o telefone que você colocou no site e me manda aqui?';
    const texto = await humanizarResposta({
      mensagemCliente: message,
      objetivo: 'Você não achou o pedido por este número. Acolha o cliente e peça o código do pedido (começa com NS-) ou o número de WhatsApp usado no site.',
      historico: conversa.historico || [],
      fallback,
      env,
    });
    return responder(texto, { aguardando: 'pedido', pendente: message, tentativasPedido: tentativas + 1 });
  }

  await pauseAgentForPhone(telefone, env);
  return responder('Vou deixar uma pessoa da nossa equipe te responder por aqui pra resolver rapidinho, tá? 🙏');
}
