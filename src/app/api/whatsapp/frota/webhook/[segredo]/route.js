import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { carregarFrota, registrarClienteEscreveu, foiORobo } from '@/lib/frotaWhatsapp';
import { entregarFilaDoCliente } from '@/lib/whatsapp';
import { atenderMensagemNoChip } from '@/lib/atendimentoChip';
import { pauseAgentForPhone, resumeAgentForPhone } from '@/lib/whatsappAgent';
import { extractAudioFromWebhook, transcribeAudioWithFailover } from '@/lib/transcribeAudio';
import { dormir } from '@/lib/humanizar';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

// Webhook dos chips da frota (Evolution, um por chip: ?chip=<id>). O segredo vai no caminho, como no
// webhook do ADM, porque nem toda versão da Evolution manda cabeçalho próprio.
//
// Mensagem do cliente → registra que ele é deste chip, entrega o aviso que estava na fila esperando
// ele chamar e, se for uma pergunta, a IA responde (src/lib/atendimentoChip.js).
// Mensagem do dono pelo celular do chip (fromMe) → a IA pausa para aquele cliente; "#ia" religa.

const VISTOS = new Map(); // id da mensagem → quando (a Evolution reenvia em caso de demora)
const BOTAO_DO_SITE = /quero receber minha m[uú]sica/i;

export function lerMensagemDoChip(body) {
  const dados = Array.isArray(body?.data) ? body.data[0] : body?.data;
  const chave = dados?.key;
  if (!chave) return null;
  const evento = String(body?.event || '').toLowerCase().replace(/_/g, '.');
  if (evento && evento !== 'messages.upsert') return null;
  const jid = String(chave.remoteJid || '');
  if (!jid || /@(g\.us|broadcast|newsletter)$/.test(jid) || jid.startsWith('status@')) return null;
  const comTelefone = [chave.remoteJidAlt, chave.senderPn, jid].find((j) => /@s\.whatsapp\.net$/.test(String(j || '')));
  const telefone = comTelefone ? String(comTelefone).split('@')[0].replace(/\D/g, '') : '';
  const m = dados.message || {};
  const texto = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || m.documentMessage?.caption || '';
  return {
    id: String(chave.id || ''),
    telefone,
    fromMe: chave.fromMe === true,
    texto: String(texto).trim(),
    temImagem: Boolean(m.imageMessage || m.documentMessage),
    dados,
  };
}

async function tratar(msg, chipId, supabase, env) {
  if (msg.fromMe) {
    // Eco do que o próprio robô mandou: não é o dono assumindo a conversa. A espera cobre o caso de o
    // aviso chegar antes de o envio terminar de anotar o id.
    await dormir(4000);
    if (await foiORobo(supabase, msg.telefone, msg.id)) return;
    if (/#(ia|bot|ligar)\b/i.test(msg.texto)) await resumeAgentForPhone(msg.telefone, env);
    else await pauseAgentForPhone(msg.telefone, env);
    return;
  }

  await registrarClienteEscreveu(supabase, msg.telefone, chipId);
  const entregues = await entregarFilaDoCliente(msg.telefone, env);
  // Quem tocou no botão do site já recebeu o aviso; não precisa de mais resposta.
  if (entregues > 0 && (!msg.texto || BOTAO_DO_SITE.test(msg.texto))) return;

  let texto = msg.texto;
  if (!texto) {
    const audio = extractAudioFromWebhook({ data: msg.dados });
    if (audio) texto = await transcribeAudioWithFailover(audio, env).catch(() => '');
  }
  // Foto ou PDF sem legenda: quase sempre comprovante de pagamento (mesma leitura do webhook antigo).
  if (!texto && msg.temImagem) texto = 'enviei o comprovante, já paguei';
  if (!texto) return;

  const r = await atenderMensagemNoChip({ telefone: msg.telefone, texto }, env);
  console.log(`[frota/webhook] chip ${chipId}: ${r}`);
}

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

  let ctx;
  try {
    ctx = await carregarFrota(env);
  } catch (err) {
    console.warn('[frota/webhook] Falha ao carregar a frota:', err?.message);
    return NextResponse.json({ ok: true, ignored: 'config_indisponivel' });
  }

  const recebido = String(params?.segredo || '');
  if (!ctx.frota.segredo || recebido !== ctx.frota.segredo) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }
  const chipId = new URL(req.url).searchParams.get('chip') || '';
  if (!ctx.frota.chips.some((c) => c.id === chipId)) return NextResponse.json({ ok: true, ignored: 'chip_desconhecido' });

  const body = await req.json().catch(() => null);
  const msg = lerMensagemDoChip(body);
  if (!msg || !msg.telefone) return NextResponse.json({ ok: true, ignored: 'nao_e_mensagem' });

  const agora = Date.now();
  for (const [id, em] of VISTOS) if (agora - em > 10 * 60 * 1000) VISTOS.delete(id);
  if (msg.id && VISTOS.has(msg.id)) return NextResponse.json({ ok: true, ignored: 'duplicada' });
  if (msg.id) VISTOS.set(msg.id, agora);

  // Responder leva alguns segundos (IA + "digitando…"): devolve já e termina em segundo plano.
  const trabalho = tratar(msg, chipId, ctx.supabase, env).catch((err) => console.warn('[frota/webhook] Erro:', err?.message));
  if (cfCtx?.waitUntil) cfCtx.waitUntil(trabalho);
  else await trabalho;

  return NextResponse.json({ ok: true });
}
