import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { lerTreino, salvarPersona, ensinar, apagarLicao, apagarDuvida } from '@/lib/personaConfig';

export const runtime = 'edge';

// Painel → Atendimentos → "Atendente do WhatsApp": quem ela é, conversas recentes, dúvidas e lições.
const falha = (err) => {
  console.warn('[admin/treino]', err?.message);
  return NextResponse.json({ error: 'Não deu para falar com o banco agora. Tente de novo.' }, { status: 500 });
};

export async function GET(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;
  try {
    return NextResponse.json(await lerTreino(env));
  } catch (err) {
    return falha(err);
  }
}

export async function POST(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;
  const body = await req.json().catch(() => null);
  const acao = String(body?.acao || '');
  try {
    if (acao === 'salvar_persona') {
      return NextResponse.json({ persona: await salvarPersona({ ligada: body.ligada !== false, nome: body.nome, jeito: body.jeito }, env) });
    }
    if (acao === 'ensinar') {
      const situacao = String(body.situacao || '').trim();
      const licao = String(body.resposta || '').trim();
      if (!situacao || !licao) return NextResponse.json({ error: 'Escreva a situação e o que ela deve responder.' }, { status: 400 });
      return NextResponse.json({ persona: await ensinar({ situacao, resposta: licao, duvidaId: String(body.duvidaId || '') }, env) });
    }
    if (acao === 'apagar_licao') return NextResponse.json({ persona: await apagarLicao(String(body.id || ''), env) });
    if (acao === 'apagar_duvida') {
      await apagarDuvida(String(body.id || ''), env);
      return NextResponse.json({ ok: true });
    }
  } catch (err) {
    if (/lições/.test(err?.message || '')) return NextResponse.json({ error: err.message }, { status: 409 });
    return falha(err);
  }
  return NextResponse.json({ error: 'Ação desconhecida.' }, { status: 400 });
}
