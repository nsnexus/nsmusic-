import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requestSunoGeneration } from '@/lib/suno';

export const runtime = 'edge';

const ERRO_PACOTE_FAMILIA = 'Não foi possível usar uma geração do Pacote Família. Volte à página do pacote, confira o saldo e inicie uma nova música com o mesmo WhatsApp da compra.';

export async function POST(req) {
  try {
    const { prompt, tags, orderId, useCustomVoice, vozReserva, familiaRef: familiaRefRecebida } = await req.json();
    let familiaRef = familiaRefRecebida;

    if (!prompt?.trim() || !tags?.trim()) {
      return NextResponse.json({ error: 'Estilo musical e detalhes do homenageado são obrigatórios.' }, { status: 400 });
    }
    // Toda geração precisa de um pedido: sem ele, as travas (bloqueio, cota, pagamento) eram puladas,
    // a Kie gerava e o cliente ouvia uma prévia que não tinha como pagar (12/12/2026).
    if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(orderId.trim())) {
      return NextResponse.json({ error: 'Não encontramos o seu pedido. Volte uma etapa e aprove a letra de novo.' }, { status: 400 });
    }
    if (familiaRef && (!orderId || typeof familiaRef !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(familiaRef))) {
      return NextResponse.json({ error: ERRO_PACOTE_FAMILIA }, { status: 409 });
    }

    let env = {};
    try {
      const ctx = getRequestContext();
      if (ctx?.env) env = ctx.env;
    } catch (e) {}

    let bonusVinculado = null;
    let geracaoExtra = null;
    let jaTinhaGeracao = false;
    if (orderId) {
      try {
        const { findOrderByIdOrNumber } = await import('@/lib/orderLookup');
        const { isContactBlocked } = await import('@/lib/blocklist');
        const { isBlockedByFreeLimit } = await import('@/app/api/orders/create/route');
        const order = await findOrderByIdOrNumber(orderId, env, { throwOnError: true });
        if (familiaRef && !order) {
          return NextResponse.json({ error: ERRO_PACOTE_FAMILIA }, { status: 409 });
        }
        if (!order) {
          return NextResponse.json({ error: 'Não encontramos o seu pedido. Volte uma etapa e aprove a letra de novo.' }, { status: 404 });
        }
        if (order) {
          familiaRef = order.familiaRef || familiaRef;
          jaTinhaGeracao = Boolean(order.sunoTaskId);
          const { obterIpDoCliente, isBlockedByIpLimit } = await import('@/lib/cotaPorIp');
          const ipDoCliente = obterIpDoCliente(req);
          const block = await isContactBlocked(order.customerPhone, order.customerEmail, env, ipDoCliente);
          if (block.blocked) {
            return NextResponse.json({ error: 'Contato bloqueado para novas gerações na plataforma.' }, { status: 403 });
          }

          let isPaid = order.paymentStatus === 'PAGO' || order.paymentStatus === 'PAGAMENTO_APROVADO';
          let isBonus = Boolean(order.isSecondGeneration || order.origem === 'segunda_geracao' || order.origem === 'segunda_musica');

          // Bônus que ainda não gravou: o cliente pode ter aberto o link duas vezes e criado dois
          // pedidos antes de gravar o primeiro. Só um deles usa a vaga.
          const paiId = order.parentOrderId || order.extras?.parentOrderId;
          if (isBonus && paiId && !jaTinhaGeracao && !order.audioUrl) {
            const { getOrder, updateOrder } = await import('@/lib/supabaseDb');
            const pai = await getOrder(paiId, env);
            if (pai) {
              const { vagaParaBonus, camposDaVaga, bonusVinculadoId, ERRO_BONUS_USADA } = await import('@/lib/bonusAutomatico');
              const vaga = await vagaParaBonus(pai, order.id, env);
              if (!vaga.ok) return NextResponse.json({ error: ERRO_BONUS_USADA, reason: 'bonus_usada' }, { status: 409 });
              if (bonusVinculadoId(pai) !== order.id) await updateOrder(pai.id, camposDaVaga(order.id, vaga), env);
            }
          }

          // Bônus automático: pedido novo não pago de quem já pagou e ainda tem a 2ª geração sobrando
          // vira esse bônus aqui, antes de gerar (ver src/lib/bonusAutomatico.js).
          if (!familiaRef && !isPaid && !isBonus && order.customerPhone) {
            try {
              const { encontrarBonusDisponivel, vincularPedidoAoBonus } = await import('@/lib/bonusAutomatico');
              const parent = await encontrarBonusDisponivel(order.customerPhone, env, { orderIdAtual: order.id, somenteMesmoDia: true });
              if (parent) {
                bonusVinculado = await vincularPedidoAoBonus(order.id, parent, env);
                isPaid = true;
                isBonus = true;
              }
            } catch (bonusErr) {
              console.warn('[suno/generate] Falha ao vincular bônus automático:', bonusErr?.message);
            }
          }

          // O botão na entrega usa o pacote escolhido. A criação comum tenta o bônus antes do saldo extra.
          if (!isPaid && !isBonus && order.customerPhone) {
            try {
              const { encontrarPacoteComSaldo, usarGeracaoExtra } = await import('@/lib/geracoesExtras');
              const achado = await encontrarPacoteComSaldo(order.customerPhone, env, { orderIdAtual: order.id, familiaRef });
              if (achado) {
                geracaoExtra = await usarGeracaoExtra(order.id, achado, env);
                isPaid = true;
              }
            } catch (extraErr) {
              console.warn('[suno/generate] Falha ao usar geração extra do Pacote Família:', extraErr?.message);
            }
          }

          if (familiaRef && !isPaid) {
            return NextResponse.json({ error: ERRO_PACOTE_FAMILIA }, { status: 409 });
          }

          if (!isPaid && !isBonus) {
            // O próprio pedido já existe e não conta contra ele mesmo: sem isso, o 5º pedido grátis
            // era criado (4 anteriores < 5) e a música dele falhava aqui (5 >= 5).
            const ignorar = { ignorarPedido: order.orderNumber };
            const freeLimitBlocked = (await isBlockedByFreeLimit(order.customerPhone, order.customerEmail, env, ignorar))
              || (await isBlockedByIpLimit(ipDoCliente, env, ignorar));
            if (freeLimitBlocked) {
              return NextResponse.json(
                { error: 'Você atingiu o limite de músicas geradas sem pagamento. Realize o pagamento de uma das músicas para continuar.', blocked: true, reason: 'cota_excedida' },
                { status: 403 }
              );
            }
          }
        }
      } catch (checkErr) {
        console.warn('[suno/generate] Falha ao conferir bloqueio do pedido:', checkErr.message);
        if (checkErr?.code === 'ORDER_LOOKUP_DB_ERROR') {
          return NextResponse.json(
            { error: 'O sistema está instável no momento. Tente novamente em alguns segundos.', codigo: 'banco_indisponivel' },
            { status: 503 }
          );
        }
        if (familiaRef) {
          return NextResponse.json({ error: 'O saldo do Pacote Família está indisponível no momento. Tente novamente em instantes.' }, { status: 503 });
        }
      }
    }

    // A chamada de fato à Kie.ai e a persistência do vínculo taskId->orderId vivem em
    // src/lib/suno.js — compartilhado com a retentativa automática (polling em tempo real e
    // reconciliação por cron), para as três nunca divergirem no que significa "gerar uma música".
    const gerar = async () => {
      const r = await requestSunoGeneration({ orderId, prompt, tags, useCustomVoice }, env);
      if (r.ok || !r.vozExpirada || useCustomVoice === true) return r;
      // A voz do cliente venceu entre preencher e gerar: a música sai com a voz que ele escolheu (ou a
      // do mesmo gênero), em vez de travar o pedido. Ele renova a própria voz na página do pedido.
      const { getOrder, updateOrder } = await import('@/lib/supabaseDb');
      const pedido = await getOrder(orderId, env);
      const voz = ['feminina', 'masculina', 'dueto'].includes(vozReserva) ? vozReserva
        : (pedido?.generoVoz || pedido?.extras?.generoVoz || 'masculina');
      const { trocarVozNasTags } = await import('@/lib/vozTags');
      await updateOrder(orderId, { isCustomVoice: false, voiceType: voz }, env);
      return requestSunoGeneration({ orderId, prompt, tags: trocarVozNasTags(tags, voz), useCustomVoice: false }, env);
    };
    const persistPromise = gerar();

    // Envolvido em waitUntil: se o cliente fechar a aba/desconectar bem aqui, o Cloudflare pode
    // cancelar o resto da execução do Worker antes desse await terminar — a Kie.ai já recebeu e vai
    // gerar a música mesmo assim, então sem waitUntil o taskId ficava órfão (sem orderId associado)
    // e nada encontraria pra onde escrever o resultado depois.
    try {
      const { ctx } = getRequestContext();
      if (ctx?.waitUntil) ctx.waitUntil(persistPromise.catch(() => {}));
    } catch (e) {}

    const result = await persistPromise;
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status || 502 });
    }

    // Quem pediu esta versão: o painel manda o token do admin. Fica no pedido para o atendimento
    // saber se a versão nova foi pedida pelo dono ou pelo bot (05/12/2026). Nunca derruba a geração.
    let peloPainel = false;
    if (orderId && req.headers.get('authorization')) {
      try {
        const { requireAdmin } = await import('@/lib/auth');
        const admin = await requireAdmin(req, env);
        if (admin?.ok) {
          peloPainel = true;
          const { getOrder, updateOrder } = await import('@/lib/supabaseDb');
          const atual = await getOrder(orderId, env);
          const lista = Array.isArray(atual?.geracoesPeloPainel) ? atual.geracoesPeloPainel : [];
          await updateOrder(orderId, {
            geracoesPeloPainel: [...lista, { taskId: result.taskId, em: new Date().toISOString() }].slice(-20),
          }, env);
        }
      } catch (e) {
        console.warn('[suno/generate] Não registrou a origem (painel):', e?.message);
      }
    }

    // O próprio cliente gerou de novo pelo site (a primeira versão já é dele, não precisa de registro).
    if (jaTinhaGeracao && !peloPainel) {
      const { registrarGeracao } = await import('@/lib/origemVersao');
      await registrarGeracao(orderId, { taskId: result.taskId, por: 'cliente' }, env);
    }

    return NextResponse.json({
      taskId: result.taskId,
      status: 'PROCESSING',
      ...(bonusVinculado ? { bonusAutomatico: true, parentOrderId: bonusVinculado.parentOrderId, parentOrderNumber: bonusVinculado.parentOrderNumber } : {}),
      ...(geracaoExtra ? { geracaoExtra: true, familiaOrderNumber: geracaoExtra.familiaOrderNumber, geracoesExtrasRestantes: geracaoExtra.restantes, geracoesExtrasTotal: geracaoExtra.total } : {}),
    });
  } catch (error) {
    console.error('Erro fatal na rota /api/suno/generate:', error);
    return NextResponse.json({ error: 'Erro interno ao iniciar a geração da música.' }, { status: 500 });
  }
}
