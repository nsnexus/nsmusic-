import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { carregarContexto } from '@/lib/instagramAutomacao';
import { verificarPermissoes } from '@/lib/instagramGraph';
import { PERMISSOES_DM } from '@/lib/metaDm';
import { lerConfigDm, salvarConfigDm, lerEstadoDm, executarDm, montarMensagemDm, MENSAGEM_PADRAO } from '@/lib/dmAutomacao';
import { lerConfigSite } from '@/lib/configSite';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Resposta automática do Direct/Messenger: ler e salvar a configuração, testar e rodar agora.
// O token nunca volta para o navegador.

async function montarResposta(ctx, env) {
  const [config, estado, cfgSite] = await Promise.all([
    lerConfigDm(ctx.supabase),
    lerEstadoDm(ctx.supabase),
    lerConfigSite(env).catch(() => null),
  ]);
  let faltando = [];
  if (ctx.token) {
    try {
      const perms = await verificarPermissoes(ctx.token);
      faltando = Object.values(PERMISSOES_DM).filter((p) => !perms.concedidas.includes(p));
    } catch (err) {
      console.warn('[admin/instagram/dm] Não foi possível ler as permissões:', err.code || err.name);
    }
  }
  return {
    ok: true,
    config,
    mensagemPadrao: MENSAGEM_PADRAO,
    previa: montarMensagemDm(config.mensagem, { whatsapp: cfgSite?.whatsappSuporte }),
    temToken: Boolean(ctx.token),
    faltando,
    historico: estado.historico,
    ultimaExecucao: estado.ultimaExecucao,
  };
}

export async function GET(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;
  try {
    const ctx = await carregarContexto(env);
    if (!ctx.supabase) return NextResponse.json({ error: 'Supabase não configurado.' }, { status: 500 });
    return NextResponse.json(await montarResposta(ctx, env));
  } catch (err) {
    console.error('[admin/instagram/dm] Erro ao ler:', err.message);
    return NextResponse.json({ error: 'Não foi possível carregar a configuração do Direct.' }, { status: 500 });
  }
}

export async function POST(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;
  const body = await req.json().catch(() => ({}));
  const acao = String(body?.action || '');

  try {
    const ctx = await carregarContexto(env);
    if (!ctx.supabase) return NextResponse.json({ error: 'Supabase não configurado.' }, { status: 500 });

    if (acao === 'testar' || acao === 'rodar') {
      const r = await executarDm({ env, simular: acao === 'testar' });
      if (!r.ok) return NextResponse.json({ error: r.erro || 'Não foi possível rodar agora.', motivo: r.motivo }, { status: 424 });
      return NextResponse.json({ ...(await montarResposta(ctx, env)), resultado: r });
    }

    if (acao !== 'salvar') return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
    const atual = await lerConfigDm(ctx.supabase);
    const agoraIso = new Date().toISOString();
    const novo = { ...atual };
    if (typeof body.instagramLigado === 'boolean') {
      if (body.instagramLigado && !atual.instagramLigado) novo.instagramLigadoEm = agoraIso;
      novo.instagramLigado = body.instagramLigado;
    }
    if (typeof body.facebookLigado === 'boolean') {
      if (body.facebookLigado && !atual.facebookLigado) novo.facebookLigadoEm = agoraIso;
      novo.facebookLigado = body.facebookLigado;
    }
    if (typeof body.mensagem === 'string') {
      const m = body.mensagem.trim();
      if (m.length > 900) return NextResponse.json({ error: 'A mensagem pode ter no máximo 900 caracteres.' }, { status: 400 });
      novo.mensagem = m || MENSAGEM_PADRAO;
    }
    await salvarConfigDm(ctx.supabase, novo);
    return NextResponse.json(await montarResposta(ctx, env));
  } catch (err) {
    console.error('[admin/instagram/dm] Erro:', err.message);
    return NextResponse.json({ error: 'Não foi possível salvar.' }, { status: 500 });
  }
}
