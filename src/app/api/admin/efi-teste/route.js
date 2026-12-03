import { NextResponse } from 'next/server';
import { abrirRotaAdmin } from '@/lib/adminRoute';
import { diagnosticarEfi } from '@/lib/efi';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Botão "Testar Efí" do dashboard: diz se o Pix da Efí está gerando e, se não, em que etapa e por quê.
export async function POST(req) {
  const { env, resposta } = await abrirRotaAdmin(req);
  if (resposta) return resposta;
  const r = await diagnosticarEfi(env);
  return NextResponse.json(r, { headers: { 'Cache-Control': 'no-store' } });
}
