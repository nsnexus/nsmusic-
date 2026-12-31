import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { carregarFrota } from '@/lib/frotaWhatsapp';
import { processarAutoResponder, devolverParaAtendente, acompanharGravacao } from '@/lib/autoresponderHandler';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Webhook para o app Android "AutoResponder for WA" (Web Server).
// Segredo no caminho: aceita AUTORESPONDER_SECRET (se configurado) ou o mesmo segredo da frota.
// Responde no formato oficial: { replies: [{ message: "..." }] }.
export async function POST(req, { params }) {
  let env = {};
  try {
    const rc = getRequestContext();
    if (rc?.env) env = rc.env;
  } catch (e) {
    // dev local: segue com process.env
  }

  const recebido = String(params?.segredo || '').trim();
  const segredoEnv = String(env?.AUTORESPONDER_SECRET || process.env.AUTORESPONDER_SECRET || '').trim();

  let autorizado = Boolean(segredoEnv && recebido && recebido === segredoEnv);
  if (!autorizado) {
    try {
      const { frota } = await carregarFrota(env);
      autorizado = Boolean(frota?.segredo && recebido && recebido === frota.segredo);
    } catch (err) {
      console.warn('[autoresponder] Falha ao validar segredo:', err?.message);
    }
  }

  if (!autorizado) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ replies: [] });
  }

  // App NS Responder: o dono resolveu e devolve a conversa para a atendente.
  if (body.acao === 'devolver') {
    const { ok, continua } = await devolverParaAtendente(body, env).catch((err) => {
      console.warn('[autoresponder] Falha ao devolver a conversa:', err?.message);
      return { ok: false };
    });
    return ok ? NextResponse.json({ ok, ...(continua ? { continua } : {}) }) : NextResponse.json({ error: 'Não deu para devolver agora.' }, { status: 503 });
  }

  // App NS Responder 1.9: "a versão nova deste cliente já saiu?"
  if (body.acao === 'acompanhar') {
    return NextResponse.json(await acompanharGravacao(body, env).catch((err) => {
      console.warn('[autoresponder] Falha ao acompanhar a gravação:', err?.message);
      return { replies: [], fim: false };
    }));
  }

  try {
    const resposta = await processarAutoResponder(body, env);
    return NextResponse.json(resposta);
  } catch (err) {
    console.warn('[autoresponder] Erro ao processar mensagem:', err?.message);
    return NextResponse.json({ replies: [] });
  }
}
