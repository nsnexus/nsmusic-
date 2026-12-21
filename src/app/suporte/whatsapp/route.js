import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { lerConfigSite, WHATSAPP_SUPORTE_PADRAO, normalizarNumeroWhatsapp } from '@/lib/configSite';
import { linkDeAtendimento } from '@/lib/frotaWhatsapp';
import { caminhoDoSuporte } from '@/lib/linkSuporteSite';

export const runtime = 'edge';

/**
 * Link direto para o WhatsApp de suporte (/suporte/whatsapp). O /suporte virou o chat do site
 * (src/app/suporte/page.jsx); este redirect fica para quem quiser ir direto ao WhatsApp.
 * Redireciona o cliente diretamente para o número oficial de suporte configurado
 * no Painel Administrativo em tempo real, sem precisar de deploy ou alterar modelos da Meta.
 */
export async function GET(req) {
  let env = {};
  try {
    const ctx = getRequestContext();
    if (ctx?.env) env = ctx.env;
  } catch (e) {}

  const config = await lerConfigSite(env);
  const numero = normalizarNumeroWhatsapp(config?.whatsappSuporte) || WHATSAPP_SUPORTE_PADRAO;

  const { searchParams } = new URL(req.url);
  const pedido = searchParams.get('pedido') || searchParams.get('id') || searchParams.get('orderId');
  // `t`: mensagem pronta vinda dos botões do site (src/lib/useWhatsappSuporte.js:linkWhatsapp).
  const proprio = String(searchParams.get('t') || '').slice(0, 500);

  // Botões do site vão primeiro para o chat de suporte (src/lib/linkSuporteSite.js). Só o próprio
  // chat, quando o cliente pede atendente, manda `direto=1` e segue para o WhatsApp.
  if (searchParams.get('direto') !== '1') {
    return NextResponse.redirect(new URL(caminhoDoSuporte({ pedido, texto: proprio }), req.url), 307);
  }
  const texto = proprio || (pedido
    ? `Olá! Preciso de ajuda com o meu pedido #${pedido} no NS Music.`
    : 'Olá! Preciso de ajuda com o meu pedido no NS Music.');

  // Os atendimentos rodam entre os números de atendimento conectados no painel (Automação → Chips);
  // sem nenhum conectado, vai para o número de suporte do painel.
  const destino = await linkDeAtendimento(env, { texto })
    || `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
  return NextResponse.redirect(destino, 307);
}
