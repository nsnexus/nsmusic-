import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { getEvolutionConfig } from '@/lib/whatsapp';
import { getCloudApiConfig } from '@/lib/whatsappCloudApi';
import { lerApiOficial, salvarApiOficial } from '@/lib/apiOficialConfig';
import { lerSaudeDaSemana, calcularSaude } from '@/lib/saudeChip';
import { DOMINIO_CANONICO } from '@/lib/siteUrl';
import {
  carregarFrota, salvarFrota, normalizarChip, gerarIdChip, gerarSegredoFrota, MAX_CHIPS,
  evolutionDoChip, estadoDoChip, conectarChip, numeroDoChip, anotarNumero, removerInstancia, lerUsoDoDia, limiteDoChip,
  definirWebhookDoChip, WEBHOOK_VERSAO,
} from '@/lib/frotaWhatsapp';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

function urlDoWebhook(frota, chipId) {
  return `${DOMINIO_CANONICO}/api/whatsapp/frota/webhook/${frota.segredo}?chip=${chipId}`;
}

// A chave de cada instância nunca volta para o navegador.
async function publico({ supabase, frota }, evoBase, env, { atualizarNumeros = false } = {}) {
  const [uso, saude, apiOficial] = await Promise.all([
    lerUsoDoDia(supabase, frota.chips),
    lerSaudeDaSemana(supabase, frota.chips.map((c) => c.id)),
    lerApiOficial(env, { usarCache: false }),
  ]);
  let mudou = false;
  const chips = await Promise.all(frota.chips.map(async (c) => {
    const evo = evolutionDoChip(evoBase, c);
    const estado = await estadoDoChip(evo, { usarCache: false });
    if (atualizarNumeros && estado === 'open') {
      if (anotarNumero(c, await numeroDoChip(evo))) mudou = true;
    }
    // Reconectou (QR de novo): o problema de antes ficou para trás.
    if (estado === 'open' && c.problema) { c.problema = null; mudou = true; }
    return {
      id: c.id, apelido: c.apelido, ligado: c.ligado, aquecendo: c.aquecendo, limiteDia: c.limiteDia,
      limiteHoje: limiteDoChip(c), enviadosHoje: uso[c.id] || 0, numero: c.numero, estado,
      problema: c.problema, semana: saude[c.id], saude: calcularSaude({ totais: saude[c.id], estado, problema: c.problema }),
    };
  }));
  if (mudou) await salvarFrota(supabase, frota);
  return {
    ok: true, chips, maxChips: MAX_CHIPS,
    // Só para o admin logado: endereço que vai no app AutoResponder (tem segredo no caminho).
    autoResponderUrl: frota.segredo ? `${DOMINIO_CANONICO}/api/whatsapp/autoresponder/${frota.segredo}` : '',
    apiOficial: { ativa: apiOficial.ativa, reserva: apiOficial.reserva, configurada: getCloudApiConfig(env).enabled },
  };
}

// Chips conectados antes da saúde existir não mandam confirmação de entrega nem queda: atualiza o
// webhook deles uma vez, quando o painel abre.
async function atualizarWebhooks({ supabase, frota }, evoBase) {
  if (frota.webhookVersao >= WEBHOOK_VERSAO || !frota.chips.length) return;
  const resultados = await Promise.all(frota.chips.map((c) => definirWebhookDoChip(evolutionDoChip(evoBase, c), urlDoWebhook(frota, c.id)).catch(() => ({ ok: false }))));
  if (resultados.every((r) => r?.ok)) {
    frota.webhookVersao = WEBHOOK_VERSAO;
    await salvarFrota(supabase, frota);
  }
}

async function abrir(env) {
  const ctx = await carregarFrota(env);
  if (!ctx.supabase) return { erro: NextResponse.json({ error: 'Supabase não configurado.' }, { status: 500 }) };
  const evoBase = await getEvolutionConfig(env);
  if (!evoBase?.baseUrl || !evoBase?.token) {
    return { erro: NextResponse.json({ error: 'A Evolution API não está configurada no site.' }, { status: 400 }) };
  }
  if (!ctx.frota.segredo) ctx.frota.segredo = gerarSegredoFrota();
  return { ctx, evoBase };
}

export async function GET(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;
  try {
    const { ctx, evoBase, erro } = await abrir(env);
    if (erro) return erro;
    await atualizarWebhooks(ctx, evoBase);
    return NextResponse.json(await publico(ctx, evoBase, env, { atualizarNumeros: true }));
  } catch (err) {
    console.error('[admin/whatsapp-frota] Erro ao ler:', err.message);
    return NextResponse.json({ error: 'Não foi possível carregar a frota.' }, { status: 500 });
  }
}

export async function POST(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;

  const body = await req.json().catch(() => null);
  const acao = String(body?.action || '');
  if (!['adicionar', 'conectar', 'salvar', 'remover', 'api_oficial'].includes(acao)) {
    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  }
  if (acao === 'api_oficial' && (typeof body?.ativa !== 'boolean' || typeof body?.reserva !== 'boolean')) {
    return NextResponse.json({ error: 'Informe se a API oficial fica ligada e se fica de reserva.' }, { status: 400 });
  }
  const chipId = String(body?.id || '');
  if (!['adicionar', 'api_oficial'].includes(acao) && !/^[a-z0-9]{4,16}$/.test(chipId)) {
    return NextResponse.json({ error: 'Chip inválido.' }, { status: 400 });
  }

  try {
    const { ctx, evoBase, erro } = await abrir(env);
    if (erro) return erro;
    const { supabase, frota } = ctx;

    if (acao === 'api_oficial') {
      await salvarApiOficial(supabase, { ativa: body.ativa, reserva: body.reserva });
      return NextResponse.json(await publico(ctx, evoBase, env));
    }

    if (acao === 'adicionar') {
      if (frota.chips.length >= MAX_CHIPS) {
        return NextResponse.json({ error: `A frota já tem o máximo de ${MAX_CHIPS} chips.` }, { status: 400 });
      }
      // Chip novo entra sem teto (o dono prefere trocar chip banido a pagar a API oficial). O
      // aquecimento (até 20 por dia) fica como opção no painel.
      const chip = normalizarChip({ id: gerarIdChip(), apelido: String(body?.apelido || ''), ligado: true, aquecendo: false });
      frota.chips.push(chip);
      await salvarFrota(supabase, frota);
      const r = await conectarChip(ctx, chip, evoBase, urlDoWebhook(frota, chip.id));
      const dados = await publico(ctx, evoBase, env);
      if (!r.ok) return NextResponse.json({ ...dados, ok: false, error: r.erro }, { status: 502 });
      return NextResponse.json({ ...dados, qr: r.qr, qrChipId: chip.id, webhookOk: r.webhookOk });
    }

    const chip = frota.chips.find((c) => c.id === chipId);
    if (!chip) return NextResponse.json({ error: 'Chip não encontrado.' }, { status: 404 });

    if (acao === 'conectar') {
      await salvarFrota(supabase, frota);
      const r = await conectarChip(ctx, chip, evoBase, urlDoWebhook(frota, chip.id));
      const dados = await publico(ctx, evoBase, env);
      if (!r.ok) return NextResponse.json({ ...dados, ok: false, error: r.erro }, { status: 502 });
      return NextResponse.json({ ...dados, qr: r.qr, qrChipId: chip.id, webhookOk: r.webhookOk });
    }

    if (acao === 'salvar') {
      if (typeof body.ligado === 'boolean') chip.ligado = body.ligado;
      if (typeof body.aquecendo === 'boolean') chip.aquecendo = body.aquecendo;
      if (body.limiteDia !== undefined) {
        const n = Number.parseInt(body.limiteDia, 10);
        if (!Number.isFinite(n) || n < 1 || n > 5000) return NextResponse.json({ error: 'Limite por dia deve ficar entre 1 e 5000.' }, { status: 400 });
        chip.limiteDia = n;
      }
      if (typeof body.apelido === 'string' && body.apelido.trim()) chip.apelido = body.apelido.trim().slice(0, 40);
      await salvarFrota(supabase, frota);
      return NextResponse.json(await publico(ctx, evoBase, env));
    }

    // remover
    await removerInstancia(evolutionDoChip(evoBase, chip));
    frota.chips = frota.chips.filter((c) => c.id !== chip.id);
    await salvarFrota(supabase, frota);
    return NextResponse.json(await publico(ctx, evoBase, env));
  } catch (err) {
    console.error('[admin/whatsapp-frota] Erro:', err.message);
    return NextResponse.json({ error: 'Não foi possível concluir. Tente de novo.' }, { status: 500 });
  }
}
