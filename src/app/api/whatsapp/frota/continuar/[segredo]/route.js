import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { carregarFrota } from '@/lib/frotaWhatsapp';
import { getEvolutionConfig } from '@/lib/whatsapp';
import { enviarEmEtapas, etapasValidas } from '@/lib/envioEmEtapas';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Continuação de um envio longo pelos chips (src/lib/envioEmEtapas.js): cada requisição manda uma
// música e passa o resto adiante, porque a Cloudflare corta o segundo plano em ~30 s.
// Protegida pelo segredo do webhook da frota.
export async function POST(req, { params }) {
  let env = {};
  let cfCtx = null;
  try {
    const rc = getRequestContext();
    if (rc?.env) env = rc.env;
    cfCtx = rc?.ctx || null;
  } catch (e) {
    // Fora do runtime da Cloudflare (dev local): segue com process.env.
  }

  let frota;
  try {
    ({ frota } = await carregarFrota(env));
  } catch (err) {
    console.warn('[frota/continuar] Falha ao carregar a frota:', err?.name);
    return NextResponse.json({ error: 'Configuração indisponível.' }, { status: 503 });
  }
  const recebido = String(params?.segredo || '');
  if (!frota?.segredo || recebido !== frota.segredo) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const telefone = String(body?.telefone || '').replace(/\D/g, '');
  const etapas = etapasValidas(body?.etapas);
  if (telefone.length < 10 || telefone.length > 15 || !etapas.length) {
    return NextResponse.json({ error: 'telefone e etapas são obrigatórios.' }, { status: 400 });
  }
  const reserva = typeof body?.reserva === 'string' ? body.reserva.slice(0, 2000) : '';

  const trabalho = (async () => {
    const evoBase = await getEvolutionConfig(env);
    await enviarEmEtapas(env, telefone, etapas, { evoBase, reserva });
  })().catch((e) => console.warn('[frota/continuar] Envio falhou:', e?.message));
  if (cfCtx?.waitUntil) cfCtx.waitUntil(trabalho);
  else await trabalho;

  return NextResponse.json({ ok: true });
}
