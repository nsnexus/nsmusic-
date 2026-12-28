import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { readEnvValue } from '@/lib/envValue';
import { extractAudioTracks, saveTask, getTask, updateTaskResult } from '@/lib/db';
import { resolverSiteUrl } from '@/lib/siteUrl';
import { updateOrder } from '@/lib/supabaseDb';
import { readKieJob, readKieSongTracks, buildVoiceSongPayload, generoValido } from '@/lib/kieVoice';
import { kieRequest, getJob, consultarCriacaoDeVoz, checarVozDisponivel, regenerarFrase } from '@/lib/kieVoiceApi';
import { getVoiceInvite } from '@/lib/voiceInvites';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

function getEnv() {
  try { return getRequestContext()?.env || {}; } catch { return {}; }
}

// A Cloudflare troca o corpo de respostas 502/503/504 da função por "error code: 502": o motivo
// real da recusa da Kie sumia e a tela de gravação mostrava só "Falha ao iniciar síntese vocal"
// (30/11/2026, link do Paulo). Aqui a falha vira 4xx com mensagem em português e o código do
// provedor, que o cliente pode repassar ao atendimento. O texto bruto da Kie fica só no log.
function respostaDeErro(error, acao) {
  const codigo = Number(error?.providerCode) || 0;
  const bruto = String(error?.message || '');
  console.warn(`[voice/task] ${acao || 'consulta'} falhou: código ${codigo || 'sem código'} — ${bruto.slice(0, 200)}`);
  let mensagem;
  let status = 422;
  if (codigo === 429 || error?.status === 429) {
    mensagem = 'Muitas tentativas seguidas. Espere 1 minuto e tente de novo.';
    status = 429;
  } else if (codigo === 402 || codigo === 433 || /cr[eé]dit|balance|insufficient/i.test(bruto)) {
    mensagem = 'A clonagem de voz está temporariamente indisponível. Avise o atendimento que nós resolvemos.';
    status = 424;
  } else if (codigo === 401 || codigo === 403) {
    mensagem = 'A clonagem de voz está temporariamente indisponível. Avise o atendimento que nós resolvemos.';
    status = 424;
  } else if (acao === 'create_voice') {
    mensagem = 'A IA não aceitou a gravação da frase. Grave de novo num lugar silencioso, lendo a frase inteira com calma e em voz clara.';
  } else if (acao === 'request_phrase') {
    mensagem = 'A IA não aceitou a amostra de voz. Grave de novo num lugar silencioso, falando ou cantando por pelo menos 15 segundos.';
  } else {
    mensagem = 'Não foi possível falar com a IA de voz agora. Tente de novo em instantes.';
    status = 424;
  }
  return NextResponse.json({ error: mensagem, codigo: codigo || null }, { status });
}


export async function POST(req) {
  const env = getEnv();
  const key = readEnvValue(env, 'KIE_API_KEY');
  if (!key) return NextResponse.json({ error: 'Configuração de voz indisponível no servidor.' }, { status: 503 });
  let acaoDoPedido = '';
  try {
    const body = await req.json();
    acaoDoPedido = String(body?.action || '');
    // Renovação de voz expirada: só por um link de renovação ativo, e só para a voz dele —
    // senão qualquer um poderia trocar a frase da voz de outro cliente.
    if (body.action === 'regenerate_phrase') {
      const invite = typeof body.token === 'string' ? await getVoiceInvite(body.token, env) : null;
      if (!invite || invite.active === false || invite.modo !== 'renovar' || !invite.voiceId || invite.status === 'concluido') {
        return NextResponse.json({ error: 'Este link de renovação não é válido. Peça um novo ao atendimento.' }, { status: 403 });
      }
      await regenerarFrase(invite.voiceId, key);
      return NextResponse.json({ ok: true, taskId: invite.voiceId });
    }
    let payload;
    if (body.action === 'request_phrase') {
      if (!body.voiceUrl) return NextResponse.json({ error: 'Envie a amostra de voz.' }, { status: 400 });
      payload = {
        model: 'ai-music-api/validation-phrase',
        input: { voice_url: body.voiceUrl, vocal_start_s: Number(body.vocalStart) || 0, vocal_end_s: Number(body.vocalEnd) || 20, language: body.language || 'pt' },
      };
    } else if (body.action === 'create_voice') {
      if (!body.phraseTaskId || !body.verifyUrl) return NextResponse.json({ error: 'A frase de validação e sua gravação são obrigatórias.' }, { status: 400 });
      payload = {
        model: 'ai-music-api/create-voice',
        input: { task_id: body.phraseTaskId, verify_url: body.verifyUrl, voice_name: body.voiceName || 'Voz do Cliente', description: body.description || 'Voz personalizada', style: body.style || 'acoustic' },
      };
    } else if (body.action === 'generate_song') {
      if (!body.voiceId || !body.prompt) return NextResponse.json({ error: 'Voz validada e letra são obrigatórias.' }, { status: 400 });
      // Current Voice IDs refer to the validation task, never its internal persona UUID.
      if (/^[a-f0-9]{32}$/i.test(body.voiceId)) {
        const voice = readKieJob(await getJob(body.voiceId, key));
        if (voice.state !== 'success') return NextResponse.json({ error: voice.failMsg || 'Sua voz ainda não concluiu a validação. Aguarde ou grave novamente.' }, { status: 409 });
      }
      // Voz salva que a Kie não aceita mais: avisa já, para a tela oferecer a renovação, em vez de
      // mandar gerar e falhar minutos depois. Voz recém-gravada (com phraseTaskId) pode levar alguns
      // segundos para ser liberada, então ali só vale o "expirou" explícito.
      const estado = await checarVozDisponivel(String(body.voiceId), key);
      if (estado.disponivel === false && (estado.expirada || !body.phraseTaskId)) {
        return NextResponse.json({ error: 'A sua voz salva venceu na IA. Renove lendo uma frase curta.', vozExpirada: true }, { status: 409 });
      }
      const secret = readEnvValue(env, 'KIE_WEBHOOK_SECRET');
      const callback = `${resolverSiteUrl(readEnvValue(env, 'NEXT_PUBLIC_SITE_URL'))}/api/suno/webhook${secret ? `?secret=${encodeURIComponent(secret)}` : ''}`;
      const { lerFidelidadeVoz } = await import('@/lib/vozFidelidade');
      payload = buildVoiceSongPayload(body, callback, await lerFidelidadeVoz(env));
    } else {
      return NextResponse.json({ error: 'Ação não reconhecida.' }, { status: 400 });
    }

    let data;
    try {
      data = await kieRequest('jobs/createTask', key, payload);
    } catch (createErr) {
      if (body.action === 'request_phrase' && [401, 403, 404, 422, 502].includes(createErr.providerCode || createErr.status)) {
        try {
          data = await kieRequest('voice/validate', key, {
            voice_url: body.voiceUrl,
            vocal_start_s: Number(body.vocalStart) || 0,
            vocal_end_s: Number(body.vocalEnd) || 20,
            language: body.language || 'pt',
          });
        } catch (e2) {
          data = await kieRequest('jobs/createTask', key, {
            model: 'ai-music-api/generate-voice',
            input: {
              voiceUrl: body.voiceUrl,
              vocalStartS: Number(body.vocalStart) || 0,
              vocalEndS: Number(body.vocalEnd) || 20,
              language: body.language || 'pt',
            }
          });
        }
      } else if (body.action === 'create_voice' && [401, 403, 404, 422, 502].includes(createErr.providerCode || createErr.status)) {
        data = await kieRequest('voice/generate', key, {
          taskId: body.phraseTaskId,
          verifyUrl: body.verifyUrl,
          voiceName: body.voiceName || 'Voz do Cliente',
          description: body.description || 'Voz personalizada',
          style: body.style || 'acoustic',
          singerSkillLevel: 'beginner'
        });
      } else {
        throw createErr;
      }
    }
    const createdTaskId = data?.data?.taskId || data?.data?.task_id || data?.taskId;
    if (!createdTaskId) throw new Error('A IA não retornou o identificador da tarefa. Tente novamente.');
    if (body.action === 'generate_song' && body.orderId) {
      await saveTask(createdTaskId, 'PROCESSING', { kieTaskApi: 'jobs' }, body.orderId, { provider: 'kie', customVoiceId: body.voiceId }, env);
      await updateOrder(body.orderId, {
        productionStatus: 'GERANDO_AUDIO', sunoTaskId: createdTaskId, sunoProvider: 'kie',
        customVoiceId: body.voiceId, isCustomVoice: true, voiceType: 'minha_voz',
        ...(generoValido(body.generoVoz) ? { generoVoz: body.generoVoz } : {}),
        sunoRequestedAt: new Date().toISOString(), sunoError: null,
      }, env);
      if (generoValido(body.generoVoz)) {
        try {
          const [{ getOrder }, { lembrarGeneroDaVoz }] = await Promise.all([import('@/lib/supabaseDb'), import('@/lib/customerVoices')]);
          await lembrarGeneroDaVoz((await getOrder(body.orderId, env))?.customerPhone, body.voiceId, body.generoVoz, env);
        } catch (e) {
          console.warn('[voice/task] Não guardou o gênero da voz para as próximas músicas:', e?.message);
        }
      }
    }
    // Poll the ORIGINAL validation task, not the create-voice acknowledgement.
    return NextResponse.json({ ok: true, taskId: body.action === 'create_voice' ? body.phraseTaskId : createdTaskId, submissionTaskId: createdTaskId });
  } catch (error) {
    return respostaDeErro(error, acaoDoPedido);
  }
}

export async function GET(req) {
  const env = getEnv();
  const key = readEnvValue(env, 'KIE_API_KEY');
  if (!key) return NextResponse.json({ error: 'Configuração de voz indisponível no servidor.' }, { status: 503 });
  const { searchParams } = new URL(req.url);
  const taskId = searchParams.get('taskId');
  const type = searchParams.get('type') || 'job';
  if (!taskId) return NextResponse.json({ error: 'taskId é obrigatório.' }, { status: 400 });
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(taskId)) return NextResponse.json({ error: 'taskId inválido.' }, { status: 400 });
  // A voz pode ser usada agora? (check-voice, grátis.) A tela de gravação só mostra "pronto"
  // depois disto: a tarefa de validação fica "success" antes de a voz existir de verdade.
  if (type === 'voz') {
    const r = await checarVozDisponivel(taskId, key);
    return NextResponse.json({ ok: true, ...r }, { headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    let data;
    try { data = await getJob(taskId, key); }
    catch (error) {
      // Preserve polling for songs submitted before the jobs API migration.
      if (type !== 'generate' || ![404, 422].includes(error.providerCode)) throw error;
      data = await kieRequest(`generate/record-info?taskId=${encodeURIComponent(taskId)}`, key);
    }
    let job = readKieJob(data);

    if (type === 'phrase' && !job.phrase) {
      try {
        const vi = await kieRequest(`voice/validate-info?taskId=${encodeURIComponent(taskId)}`, key);
        if (vi?.data?.validateInfo) {
          job.phrase = vi.data.validateInfo;
        }
      } catch (e) {}
    }

    if (type === 'generate') {
      const tracks = extractAudioTracks({ data: readKieSongTracks(job) });
      const legacyTracks = tracks.length ? tracks : extractAudioTracks(data);
      const completed = ['success', 'completed', 'complete'].includes(job.state);
      const failed = /fail|error/.test(job.state);
      if (completed && legacyTracks.length) {
        const task = await getTask(taskId, env);
        if (task?.orderId) await updateTaskResult(taskId, { data: legacyTracks }, task.orderId, env);
      }
      return NextResponse.json({ ok: true, status: failed ? 'FAILED' : completed && legacyTracks.length ? 'COMPLETED' : 'PROCESSING', tracks: completed ? legacyTracks : [], failMsg: job.failMsg });
    }
    const voz = await consultarCriacaoDeVoz(taskId, key, { jobInicial: job, conferirGravacao: type === 'job' });
    // O cliente vê uma explicação simples; o motivo exato da Kie fica no log.
    if (/fail/.test(String(voz.state))) console.warn(`[voice/task] leitura recusada pela Kie: ${String(voz.failMsg || 'sem motivo').slice(0, 200)}`);
    return NextResponse.json({
      ok: true, state: voz.state, progress: voz.job.progress, failMsg: voz.failMsg,
      phrase: job.phrase, verifyPhraseId: voz.job.verifyPhraseId,
      completeTime: Number(data?.data?.completeTime) || null,
      voiceRecordingId: voz.job.voiceRecordingId, accountId: voz.job.accountId,
      voiceId: voz.voiceId, personaId: voz.voiceId,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return respostaDeErro(error, 'consulta');
  }
}
