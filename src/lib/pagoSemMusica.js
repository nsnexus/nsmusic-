// Pedido PAGO que ficou sem música (30/11/2026, NS-MX3TJA1U-9554-2026): a geração falhou na Kie e o
// failover para a Unifically também (sem crédito). O pedido parou em LETRA_GERADA, sem tarefa na
// Suno, e o reconcile só olhava pedidos em GERANDO_AUDIO, então ninguém tentava de novo.
//
// Roda na fase de música do /api/orders/reconcile (a cada ~15 min). Para cada pedido pago nas
// últimas 48 h sem áudio e sem tarefa: pede a geração de novo (até 3 vezes, com 10 min entre
// tentativas). Se as 3 falharem, avisa o dono no WhatsApp uma vez.
import { mapSupabaseOrderToFirestore } from './supabaseSync';
import { updateOrder } from './supabaseDb';
import { numeroDoDono } from './ownerPhone';

export const MAX_TENTATIVAS = 3;
const INTERVALO_MS = 10 * 60 * 1000;
const JANELA_MS = 48 * 60 * 60 * 1000;
const POR_RODADA = 5;

const vozClonada = (o) => Boolean(o.isCustomVoice || o.voiceType === 'minha_voz' || o.extras?.isCustomVoice);
const temAudio = (o) => Boolean(o.audioUrl || (Array.isArray(o.audioFiles) && o.audioFiles.some(Boolean)));

/** Decide se o pedido precisa (e pode) ter a geração refeita agora. */
export function precisaGerar(o, agora = Date.now()) {
  if (!o || o.deletedAt) return false;
  if (o.paymentStatus !== 'PAGAMENTO_APROVADO' && o.paymentStatus !== 'PAGO') return false;
  if (temAudio(o) || o.sunoTaskId) return false;
  if (o.productionStatus === 'GERANDO_AUDIO') return false; // o reconcile normal cuida
  if (vozClonada(o)) return false; // espera a gravação da voz do cliente
  if (!String(o.lyrics || '').trim()) return false;
  const pago = Date.parse(o.paidAt || o.createdAt || 0);
  if (!Number.isFinite(pago) || agora - pago > JANELA_MS || agora - pago < 2 * 60 * 1000) return false;
  const tentativas = Number(o.autoGeracaoTentativas) || 0;
  if (tentativas >= MAX_TENTATIVAS) return false;
  const ultima = Date.parse(o.autoGeracaoEm || 0);
  if (Number.isFinite(ultima) && agora - ultima < INTERVALO_MS) return false;
  return true;
}

export async function gerarPagosSemMusica(env, supabase, { regerar, avisar } = {}) {
  const resultado = { verificados: 0, gerados: 0, falharam: 0, avisados: 0 };
  const agora = Date.now();
  const desde = new Date(agora - JANELA_MS).toISOString();

  const { data, error } = await supabase.from('orders').select('*')
    .is('deleted_at', null)
    .in('payment_status', ['PAGO', 'PAGAMENTO_APROVADO'])
    .gte('paid_at', desde)
    .is('audio_url', null)
    .is('suno_task_id', null)
    .order('paid_at', { ascending: false })
    .limit(30);
  if (error) throw new Error(error.message);

  const candidatos = (data || []).map(mapSupabaseOrderToFirestore).filter((o) => precisaGerar(o, agora)).slice(0, POR_RODADA);

  const fazerRegeracao = regerar || (async (pedido) => {
    const { regerarMusica } = await import('./agentTools.js');
    return regerarMusica(pedido, { pago: true, registro: { por: 'auto', tipo: 'pago_sem_musica' } }, env);
  });
  const fazerAviso = avisar || (async (texto) => {
    const { sendWApiTextMessage } = await import('./whatsapp.js');
    return sendWApiTextMessage(numeroDoDono(env), texto, env);
  });

  for (const pedido of candidatos) {
    resultado.verificados += 1;
    const tentativa = (Number(pedido.autoGeracaoTentativas) || 0) + 1;
    // Marca ANTES de pedir: duas rodadas seguidas do cron não disparam duas gerações.
    await updateOrder(pedido.id, { autoGeracaoTentativas: tentativa, autoGeracaoEm: new Date().toISOString() }, env);

    let r = null;
    try {
      r = await fazerRegeracao(pedido);
    } catch (e) {
      r = { ok: false, motivo: e?.message };
    }
    if (r?.ok) {
      resultado.gerados += 1;
      continue;
    }
    resultado.falharam += 1;
    if (tentativa >= MAX_TENTATIVAS) {
      try {
        await fazerAviso(`⚠️ *Pedido pago sem música*\n\nPedido: ${pedido.orderNumber || pedido.id}\n`
          + `Tentei gerar ${MAX_TENTATIVAS} vezes e não consegui (Kie/Unifically). Precisa gerar à mão pelo painel e conferir os créditos.`);
        resultado.avisados += 1;
      } catch (e) {
        console.warn('[pagoSemMusica] Falha ao avisar o dono:', e?.message);
      }
    }
  }
  return resultado;
}
