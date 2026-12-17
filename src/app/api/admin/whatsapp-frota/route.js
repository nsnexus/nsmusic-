import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { getEvolutionConfig } from '@/lib/whatsapp';
import { DOMINIO_CANONICO } from '@/lib/siteUrl';
import {
  carregarFrota, salvarFrota, normalizarChip, gerarIdChip, gerarSegredoFrota, MAX_CHIPS,
  evolutionDoChip, estadoDoChip, conectarChip, numeroDoChip, removerInstancia, lerUsoDoDia, limiteDoChip,
} from '@/lib/frotaWhatsapp';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

function urlDoWebhook(frota, chipId) {
  return `${DOMINIO_CANONICO}/api/whatsapp/frota/webhook/${frota.segredo}?chip=${chipId}`;
}

// A chave de cada instância nunca volta para o navegador.
async function publico({ supabase, frota }, evoBase, { atualizarNumeros = false } = {}) {
  const uso = await lerUsoDoDia(supabase, frota.chips);
  let mudou = false;
  const chips = await Promise.all(frota.chips.map(async (c) => {
    const evo = evolutionDoChip(evoBase, c);
    const estado = await estadoDoChip(evo, { usarCache: false });
    if (atualizarNumeros && estado === 'open' && !c.numero) {
      const numero = await numeroDoChip(evo);
      if (numero) { c.numero = numero; mudou = true; }
    }
    return {
      id: c.id, apelido: c.apelido, ligado: c.ligado, aquecendo: c.aquecendo, limiteDia: c.limiteDia,
      limiteHoje: limiteDoChip(c), enviadosHoje: uso[c.id] || 0, numero: c.numero, estado,
    };
  }));
  if (mudou) await salvarFrota(supabase, frota);
  return { ok: true, chips, maxChips: MAX_CHIPS };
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
    return NextResponse.json(await publico(ctx, evoBase, { atualizarNumeros: true }));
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
  if (!['adicionar', 'conectar', 'salvar', 'remover'].includes(acao)) {
    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  }
  const chipId = String(body?.id || '');
  if (acao !== 'adicionar' && !/^[a-z0-9]{4,16}$/.test(chipId)) {
    return NextResponse.json({ error: 'Chip inválido.' }, { status: 400 });
  }

  try {
    const { ctx, evoBase, erro } = await abrir(env);
    if (erro) return erro;
    const { supabase, frota } = ctx;

    if (acao === 'adicionar') {
      if (frota.chips.length >= MAX_CHIPS) {
        return NextResponse.json({ error: `A frota já tem o máximo de ${MAX_CHIPS} chips.` }, { status: 400 });
      }
      // Chip novo entra AQUECENDO (teto baixo por dia) — número recém-ativado mandando muito é o que
      // mais leva restrição. O dono desliga o aquecimento no painel depois de alguns dias.
      const chip = normalizarChip({ id: gerarIdChip(), apelido: String(body?.apelido || ''), ligado: true, aquecendo: true });
      frota.chips.push(chip);
      await salvarFrota(supabase, frota);
      const r = await conectarChip(ctx, chip, evoBase, urlDoWebhook(frota, chip.id));
      const dados = await publico(ctx, evoBase);
      if (!r.ok) return NextResponse.json({ ...dados, ok: false, error: r.erro }, { status: 502 });
      return NextResponse.json({ ...dados, qr: r.qr, qrChipId: chip.id, webhookOk: r.webhookOk });
    }

    const chip = frota.chips.find((c) => c.id === chipId);
    if (!chip) return NextResponse.json({ error: 'Chip não encontrado.' }, { status: 404 });

    if (acao === 'conectar') {
      await salvarFrota(supabase, frota);
      const r = await conectarChip(ctx, chip, evoBase, urlDoWebhook(frota, chip.id));
      const dados = await publico(ctx, evoBase);
      if (!r.ok) return NextResponse.json({ ...dados, ok: false, error: r.erro }, { status: 502 });
      return NextResponse.json({ ...dados, qr: r.qr, qrChipId: chip.id, webhookOk: r.webhookOk });
    }

    if (acao === 'salvar') {
      if (typeof body.ligado === 'boolean') chip.ligado = body.ligado;
      if (typeof body.aquecendo === 'boolean') chip.aquecendo = body.aquecendo;
      if (body.limiteDia !== undefined) {
        const n = Number.parseInt(body.limiteDia, 10);
        if (!Number.isFinite(n) || n < 1 || n > 1000) return NextResponse.json({ error: 'Limite por dia deve ficar entre 1 e 1000.' }, { status: 400 });
        chip.limiteDia = n;
      }
      if (typeof body.apelido === 'string' && body.apelido.trim()) chip.apelido = body.apelido.trim().slice(0, 40);
      await salvarFrota(supabase, frota);
      return NextResponse.json(await publico(ctx, evoBase));
    }

    // remover
    await removerInstancia(evolutionDoChip(evoBase, chip));
    frota.chips = frota.chips.filter((c) => c.id !== chip.id);
    await salvarFrota(supabase, frota);
    return NextResponse.json(await publico(ctx, evoBase));
  } catch (err) {
    console.error('[admin/whatsapp-frota] Erro:', err.message);
    return NextResponse.json({ error: 'Não foi possível concluir. Tente de novo.' }, { status: 500 });
  }
}
