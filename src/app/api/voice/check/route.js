import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { findCustomerVoice } from '@/lib/customerVoices';
import { readEnvValue } from '@/lib/envValue';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

export async function GET(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const { searchParams } = new URL(req.url);
  const phone = searchParams.get('phone');

  if (!phone || phone.trim().length < 8) {
    return NextResponse.json({ found: false, error: 'Telefone não informado ou inválido.' }, { status: 400 });
  }

  try {
    const voiceData = await findCustomerVoice(phone, env);

    if (voiceData && voiceData.status === 'ativo' && voiceData.voiceId) {
      // Vozes expiram na Kie (10/12/2026: duravam menos de 1 dia). Consulta grátis; se expirou, a
      // página mostra o botão de renovar (ler uma frase nova) em vez de "gerar com a sua voz".
      let expirada = false;
      const kieKey = readEnvValue(env, 'KIE_API_KEY');
      if (kieKey) {
        try {
          const { checarVozDisponivel } = await import('@/lib/kieVoiceApi');
          const r = await checarVozDisponivel(String(voiceData.voiceId), kieKey);
          expirada = r.disponivel === false && r.expirada;
        } catch (e) {
          console.warn('[voice/check] Não deu para consultar a voz na Kie:', e?.message);
        }
      }
      return NextResponse.json({
        found: true,
        voice: {
          phone: voiceData.phone,
          customerName: voiceData.customerName,
          voiceId: voiceData.voiceId,
          voiceRecordingId: voiceData.voiceRecordingId || null,
          status: voiceData.status,
          expirada,
        }
      });
    }

    return NextResponse.json({ found: false });
  } catch (err) {
    console.error('[voice/check] Erro ao consultar voz do cliente:', err.message);
    return NextResponse.json({ found: false, error: 'Erro ao consultar banco de dados.' }, { status: 500 });
  }
}
