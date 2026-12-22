import { NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { carregarFrota, salvarFrota, registrarClienteEscreveu, foiORobo, anotarNumero, numeroDoChip, evolutionDoChip } from '@/lib/frotaWhatsapp';
import { entregarFilaDoCliente, getEvolutionConfig, sendWhatsAppTextMessage } from '@/lib/whatsapp';
import { somarSinal, classificarQueda } from '@/lib/saudeChip';
import { numeroDoDono } from '@/lib/ownerPhone';
import { atenderMensagemNoChip, atenderFotoNoChip, juntarRajada } from '@/lib/atendimentoChip';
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

// Mensagem automática do próprio WhatsApp Business do chip (saudação / ausência). Ela chega como
// "fromMe", mas não é o dono assumindo a conversa — não pode pausar o robô (aconteceu em 20/12/2026:
// a saudação pausou o robô por 12 h e o cliente ficou sem resposta).
export function ehMensagemAutomaticaDoWhatsApp(texto) {
  const t = String(texto || '');
  return /digite o n[uú]mero da op[cç][aã]o/i.test(t) || /bem-vindo\(a\) [àa] ns ?music/i.test(t) || /no momento n[ãa]o estamos dispon[ií]veis/i.test(t);
}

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

// ---------- Saúde do chip: confirmação de entrega e quedas ----------

/** Evento de conexão do chip: { estado, codigo } ou null. */
export function lerConexaoDoChip(body) {
  const evento = String(body?.event || '').toLowerCase().replace(/_/g, '.');
  if (evento !== 'connection.update') return null;
  const d = Array.isArray(body?.data) ? body.data[0] : body?.data;
  const estado = String(d?.state || d?.connection || '').toLowerCase();
  if (!estado) return null;
  const codigo = Number(d?.statusReason ?? d?.lastDisconnect?.error?.output?.statusCode ?? 0) || null;
  return { estado, codigo };
}

/** Confirmações de entrega/leitura das mensagens que o chip mandou: { entregues, lidas }. */
export function lerEntregas(body) {
  const evento = String(body?.event || '').toLowerCase().replace(/_/g, '.');
  if (evento !== 'messages.update') return null;
  const itens = Array.isArray(body?.data) ? body.data : [body?.data];
  let entregues = 0;
  let lidas = 0;
  for (const d of itens) {
    if (!d) continue;
    const deMim = d.fromMe === true || d.key?.fromMe === true;
    if (!deMim) continue;
    const st = String(d.status ?? d.update?.status ?? '').toUpperCase();
    if (st === 'DELIVERY_ACK' || st === '3') entregues += 1;
    else if (st === 'READ' || st === 'PLAYED' || st === '4' || st === '5') lidas += 1;
  }
  return entregues || lidas ? { entregues, lidas } : null;
}

async function tratarConexao(conexao, chipId, ctx, env) {
  const { supabase, frota } = ctx;
  const chip = frota.chips.find((c) => c.id === chipId);
  if (!chip) return;
  if (conexao.estado === 'open') {
    // Conectou (talvez com outro número no mesmo cadastro): os links do site passam a usar este.
    const numero = await numeroDoChip(evolutionDoChip(await getEvolutionConfig(env), chip));
    const trocou = anotarNumero(chip, numero);
    if (trocou || chip.problema) { chip.problema = null; await salvarFrota(supabase, frota); }
    return;
  }
  if (conexao.estado !== 'close') return;
  await somarSinal(supabase, chipId, 'quedas');
  const tipo = classificarQueda(conexao.codigo);
  if (tipo === 'queda') return;
  const jaSabia = chip.problema?.tipo === tipo;
  chip.problema = { tipo, codigo: conexao.codigo, em: new Date().toISOString() };
  await salvarFrota(supabase, frota);
  if (jaSabia) return;
  // Avisa o dono uma vez por problema (sai por outro chip conectado; se todos caírem, só o painel mostra).
  const texto = tipo === 'banido'
    ? `⚠️ NS Music: o chip "${chip.apelido}"${chip.numero ? ` (+${chip.numero})` : ''} foi BANIDO pelo WhatsApp. Ele parou de enviar; os clientes dele passam para os outros chips. Veja em Painel → Automação → Frota.`
    : `⚠️ NS Music: o WhatsApp encerrou a sessão do chip "${chip.apelido}"${chip.numero ? ` (+${chip.numero})` : ''}. Pode ser banimento — confira no celular do chip e reconecte pelo painel.`;
  await sendWhatsAppTextMessage(numeroDoDono(env), texto, env).catch((e) => console.warn('[frota/webhook] Aviso ao dono falhou:', e?.message));
}

async function tratar(msg, chipId, supabase, env) {
  if (msg.fromMe) {
    // Eco do que o próprio robô mandou: não é o dono assumindo a conversa. A espera cobre o caso de o
    // aviso chegar antes de o envio terminar de anotar o id.
    await dormir(4000);
    if (await foiORobo(supabase, msg.telefone, msg.id)) return;
    if (ehMensagemAutomaticaDoWhatsApp(msg.texto)) return;
    if (/#(ia|bot|ligar)\b/i.test(msg.texto)) await resumeAgentForPhone(msg.telefone, env);
    else await pauseAgentForPhone(msg.telefone, env);
    return;
  }

  await Promise.all([
    registrarClienteEscreveu(supabase, msg.telefone, chipId),
    somarSinal(supabase, chipId, 'respostas'),
  ]);
  const entregues = await entregarFilaDoCliente(msg.telefone, env);
  // Quem tocou no botão do site já recebeu o aviso; não precisa de mais resposta.
  if (entregues > 0 && (!msg.texto || BOTAO_DO_SITE.test(msg.texto))) return;

  let texto = msg.texto;
  if (!texto) {
    const audio = extractAudioFromWebhook({ data: msg.dados });
    if (audio) texto = await transcribeAudioWithFailover(audio, env).catch(() => '');
  }
  // Foto ou PDF sem legenda: com pedido pago são as fotos do vídeo; sem pagamento, o comprovante.
  // Uma resposta por leva de fotos (src/lib/atendimentoChip.js:atenderFotoNoChip).
  // Imagem/PDF com legenda tipo "segue o comprovante" também é comprovante.
  if (msg.temImagem && (!texto || /comprovante|pix|paguei|pagamento|pago/i.test(texto))) {
    const r = await atenderFotoNoChip({ telefone: msg.telefone, chipId, dados: msg.dados }, env);
    console.log(`[frota/webhook] chip ${chipId}: ${r}`);
    return;
  }
  if (!texto) return;

  // Várias mensagens seguidas viram UMA resposta (src/lib/atendimentoChip.js:juntarRajada).
  const leva = await juntarRajada(supabase, msg.telefone, texto);
  if (leva === null) {
    console.log(`[frota/webhook] chip ${chipId}: juntou_na_rajada`);
    return;
  }
  const r = await atenderMensagemNoChip({ telefone: msg.telefone, texto: leva }, env);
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

  const conexao = lerConexaoDoChip(body);
  if (conexao) {
    const trabalho = tratarConexao(conexao, chipId, ctx, env).catch((err) => console.warn('[frota/webhook] Erro na conexão:', err?.message));
    if (cfCtx?.waitUntil) cfCtx.waitUntil(trabalho);
    else await trabalho;
    return NextResponse.json({ ok: true });
  }
  const entregas = lerEntregas(body);
  if (entregas) {
    const trabalho = Promise.all([
      entregas.entregues ? somarSinal(ctx.supabase, chipId, 'entregues', entregas.entregues) : null,
      entregas.lidas ? somarSinal(ctx.supabase, chipId, 'lidas', entregas.lidas) : null,
    ]).catch((err) => console.warn('[frota/webhook] Erro na entrega:', err?.message));
    if (cfCtx?.waitUntil) cfCtx.waitUntil(trabalho);
    else await trabalho;
    return NextResponse.json({ ok: true });
  }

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
