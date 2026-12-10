import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { requireAdmin } from '@/lib/auth';
import { getOrder, updateOrder } from '@/lib/supabaseDb';
import { getTask } from '@/lib/db';
import { readEnvValue } from '@/lib/envValue';
import { fetchKie } from '@/lib/kieFetch';
import { kieRequest } from '@/lib/kieVoiceApi';
import { investigarVoz } from '@/lib/kieVoiceDiagnostico';
import { getSupabaseEdge } from '@/lib/supabase-edge';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

// check-voice da Kie (grátis): true/false, ou lança erro quando a Kie não responde direito.
async function checarVoz(id, key) {
  const res = await fetchKie('https://api.kie.ai/api/v1/jobs/createTask', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'ai-music-api/check-voice', input: { task_id: id } }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  const disponivel = data?.data?.isAvailable;
  if (!res.ok || Number(data.code) !== 200 || typeof disponivel !== 'boolean') {
    const erro = new Error(String(data.msg || 'check-voice sem resposta válida'));
    erro.code = Number(data.code) || res.status;
    erro.msg = data.msg;
    throw erro;
  }
  return disponivel;
}

// Diagnóstico seguro: consulta GRATUITA check-voice da KIE. Nunca gera uma música,
// nunca modifica o pedido e nunca expõe a KIE_API_KEY ao navegador.
export async function POST(req) {
  let env = {};
  try { env = getRequestContext()?.env || {}; } catch {}

  const auth = await requireAdmin(req, env);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: noStore });

  try {
    const body = await req.json().catch(() => ({}));
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    if (!orderId || orderId.length > 150) {
      return NextResponse.json({ error: 'Informe um pedido válido.' }, { status: 400, headers: noStore });
    }
    const order = await getOrder(orderId, env);
    if (!order) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404, headers: noStore });

    const voiceId = order.customVoiceId || order.extras?.customVoiceId;
    if (typeof voiceId !== 'string' || !voiceId.trim()) {
      return NextResponse.json({
        ok: true, voiceAvailable: null, voiceIdSuffix: null, willUseClonedVoice: false,
        reason: 'O pedido não possui um Voice ID vinculado.',
        lastGeneration: 'unknown',
      }, { headers: noStore });
    }

    const explicitDisabled = order.isCustomVoice === false || order.extras?.isCustomVoice === false;
    const markedAsVoice = order.isCustomVoice === true || order.voiceType === 'minha_voz' || order.extras?.isCustomVoice === true;
    const selectedNow = body.useCustomVoice === true;
    const willUseClonedVoice = selectedNow && !explicitDisabled && markedAsVoice;
    const reason = !selectedNow
      ? 'A opção de usar voz clonada está desmarcada na tela.'
      : explicitDisabled
        ? 'Há um campo isCustomVoice=false salvo no pedido, mesmo com a caixa marcada. O servidor não aplicaria a clonagem.'
        : !markedAsVoice
          ? 'O pedido tem Voice ID, mas não está marcado como pedido de voz personalizada.'
          : 'O pedido está configurado para enviar a voz clonada à KIE.';

    let lastGeneration = 'unknown';
    if (order.sunoTaskId) {
      try {
        const task = await getTask(order.sunoTaskId, env);
        if (task?.result?.kieTaskApi === 'jobs') lastGeneration = 'jobs';
      } catch { /* diagnóstico opcional; não altera o resultado */ }
    }

    const key = readEnvValue(env, 'KIE_API_KEY');
    if (!key) return NextResponse.json({
      ok: false, voiceIdSuffix: voiceId.slice(-8), willUseClonedVoice, reason,
      lastGeneration, error: 'A KIE_API_KEY não está configurada neste ambiente.',
    }, { status: 503, headers: noStore });

    const kie = { consultar: (caminho) => kieRequest(caminho, key), checarVoz: (id) => checarVoz(id, key) };

    // Corrigir: troca o Voice ID do pedido (e do cadastro de timbres) por um ID que a própria Kie
    // devolveu para esta voz E que o check-voice confirma agora. Nunca aceita ID qualquer do navegador.
    if (typeof body.corrigirPara === 'string' && body.corrigirPara.trim()) {
      const novo = body.corrigirPara.trim();
      const inv = await investigarVoz(voiceId, kie);
      if (!inv.candidatos.some((c) => c.id === novo && c.disponivel === true)) {
        return NextResponse.json({ error: 'A Kie não confirmou esse ID para esta voz. Rode a verificação de novo.' }, { status: 409, headers: noStore });
      }
      await updateOrder(order.id, { customVoiceId: novo, customVoiceIdAnterior: voiceId, isCustomVoice: true, voiceType: 'minha_voz' }, env);
      let timbresAtualizados = 0;
      try {
        const supabase = getSupabaseEdge(env);
        const { data: linhas } = await supabase.from('customer_voices').select('id').eq('voice_id', voiceId).limit(5);
        for (const linha of linhas || []) {
          const { error } = await supabase.from('customer_voices').eq('id', linha.id).update({ voice_id: novo, updated_at: new Date().toISOString() });
          if (!error) timbresAtualizados += 1;
        }
      } catch (e) {
        console.warn('[admin/voice/diagnose] Pedido corrigido, mas o cadastro de timbres não:', e?.message);
      }
      return NextResponse.json({ ok: true, corrigido: true, voiceIdSuffix: novo.slice(-8), timbresAtualizados }, { headers: noStore });
    }

    let available;
    try {
      available = await checarVoz(voiceId, key);
    } catch (erro) {
      // A KIE pode devolver 422 temporariamente após criar a voz: não interpretar como inválida.
      const temporary = erro.code === 422 && /suno_user_id is missing/i.test(String(erro.msg || ''));
      return NextResponse.json({
        ok: false, voiceAvailable: null, voiceIdSuffix: voiceId.slice(-8),
        willUseClonedVoice, reason, lastGeneration, temporarilyUnavailable: temporary,
        error: temporary
          ? 'A KIE ainda não concluiu a indexação da voz. Repita a verificação.'
          : `A KIE não confirmou a disponibilidade da voz (código ${erro.code || '?'}).`,
      }, { status: 424, headers: noStore }); // 502 teria o corpo trocado pela Cloudflare
    }

    // Indisponível: investiga o que a Kie sabe desta voz e testa os outros IDs que ela devolver.
    let investigacao = null;
    if (!available) {
      try { investigacao = await investigarVoz(voiceId, kie); }
      catch (e) { investigacao = { erro: String(e?.message || 'falha na investigação').slice(0, 160) }; }
    }

    return NextResponse.json({
      ok: true, voiceAvailable: available, voiceIdSuffix: voiceId.slice(-8),
      willUseClonedVoice, reason, lastGeneration, investigacao,
      message: available
        ? 'A KIE confirmou que este Voice ID está disponível. Isso não garante semelhança do timbre na música.'
        : 'A KIE informou que este Voice ID não está disponível. Confirme se foi usado o ID da tarefa de frase de verificação.',
    }, { headers: noStore });
  } catch (err) {
    console.error('[admin/voice/diagnose] Falha de diagnóstico:', err?.message);
    return NextResponse.json({ error: 'Falha ao consultar a disponibilidade da voz na KIE.' }, { status: 502, headers: noStore });
  }
}
