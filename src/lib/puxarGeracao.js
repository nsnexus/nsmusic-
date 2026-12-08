// Pergunta ao provedor pela gravação em andamento, pela mesma rota que o painel consulta ao gerar
// (/api/suno/status), que grava a música no pedido quando ela fica pronta.
//
// Existe porque o aviso da Kie (webhook) às vezes não chega e a conferência agendada roda a cada
// 15 min: o ajuste pago de 08/12/2026 13:51 já estava pronto na Kie e só entrou no pedido às 14:00,
// quando alguém consultou. Agora qualquer abertura do pedido (página do cliente, painel, chat)
// puxa o resultado. Só depois de 1 min de gravação e no máximo ~1 vez por minuto por pedido.
// Nunca lança.

const ultimaConsultaPorPedido = new Map();

export function estaGravando(pedido) {
  return Boolean(pedido?.sunoTaskId)
    && (Boolean(pedido?.gerandoNovaVersao) || String(pedido?.productionStatus || '').toUpperCase().includes('GERANDO'));
}

export async function puxarResultadoDaGeracao(pedido, env = {}, { agora = Date.now(), fetchImpl = fetch } = {}) {
  try {
    if (!pedido?.id || !pedido?.sunoTaskId) return false;
    const desde = Date.parse(pedido.sunoRequestedAt || 0) || 0;
    if (agora - desde < 60 * 1000) return false;
    const ultima = ultimaConsultaPorPedido.get(pedido.id) || 0;
    if (agora - ultima < 50 * 1000) return false;
    ultimaConsultaPorPedido.set(pedido.id, agora);
    if (ultimaConsultaPorPedido.size > 500) ultimaConsultaPorPedido.delete(ultimaConsultaPorPedido.keys().next().value);
    const { resolverSiteUrl } = await import('./siteUrl.js');
    const base = resolverSiteUrl(String(env?.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || '').trim());
    const qs = new URLSearchParams({ taskId: pedido.sunoTaskId, orderId: pedido.id });
    const res = await fetchImpl(`${base}/api/suno/status?${qs}`, { signal: AbortSignal.timeout(20000) });
    const r = await res.json().catch(() => ({}));
    return r?.status === 'COMPLETED';
  } catch (err) {
    console.warn('[puxarGeracao] Não consegui consultar a gravação:', err?.name);
    return false;
  }
}
