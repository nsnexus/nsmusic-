// "Gerar de novo todos que falharam" (painel, 08/12/2026): depois da queda da Kie (domínio fora do
// ar das ~17h às ~19h), dezenas de pedidos ficaram parados em "letra gerada" com falha na geração,
// e o dono teria de abrir um por um. Só pedidos PAGOS (ou bônus de um pedido pago), com letra,
// sem música e com falha nas últimas 24 h.

import { isBonusOrder } from './trafficSource.js';
import { buildSunoPayload } from './sunoPayload.js';

const PAGO = new Set(['PAGO', 'PAGAMENTO_APROVADO']);
const JA_TEM_OU_GERANDO = new Set(['GERANDO_AUDIO', 'AUDIO_GERADO', 'FINALIZADO', 'ENTREGUE']);
export const LIMITE_POR_VEZ = 12;

function temMusica(p) {
  return Boolean(p?.audioUrl) || (Array.isArray(p?.audioFiles) && p.audioFiles.length > 0);
}

export function selecionarParaRegerar(pedidos = [], agora = new Date()) {
  const desde = agora.getTime() - 24 * 3600 * 1000;
  return pedidos.filter((p) => {
    if (!p || p.deletedAt || !p.sunoError || temMusica(p)) return false;
    if (JA_TEM_OU_GERANDO.has(String(p.productionStatus || '')) || p.gerandoNovaVersao) return false;
    if (!String(p.lyrics || '').trim()) return false;
    const quando = Date.parse(p.sunoErrorAt || p.updatedAt || 0) || 0;
    if (quando < desde) return false;
    return PAGO.has(String(p.paymentStatus || '')) || isBonusOrder(p);
  });
}

/** Só os dígitos finais: o mesmo cliente aparece com e sem o 55 e o 9. */
export function chaveCliente(telefone) {
  const d = String(telefone || '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-8) : '';
}

/**
 * Prévias de quem AINDA NÃO PAGOU e ficou sem música (créditos da Kie zerados em 26/12/2026: 814
 * pedidos de 761 clientes). Uma por cliente, a mais recente. Pula quem já tem outro pedido com
 * música, gravando ou pago (`atendidos`), para não gastar crédito nem mandar aviso à toa.
 */
export function selecionarPrevias(pedidos = [], atendidos = new Set(), agora = new Date()) {
  const desde = agora.getTime() - 24 * 3600 * 1000;
  const vistos = new Set();
  return [...pedidos]
    .sort((a, b) => (Date.parse(b?.createdAt || 0) || 0) - (Date.parse(a?.createdAt || 0) || 0))
    .filter((p) => {
      if (!p || p.deletedAt || !p.sunoError || temMusica(p)) return false;
      if (PAGO.has(String(p.paymentStatus || '')) || isBonusOrder(p)) return false;
      if (JA_TEM_OU_GERANDO.has(String(p.productionStatus || '')) || p.gerandoNovaVersao) return false;
      if ((Date.parse(p.sunoErrorAt || p.updatedAt || 0) || 0) < desde) return false;
      const cliente = chaveCliente(p.customerPhone);
      if (!cliente || atendidos.has(cliente) || vistos.has(cliente)) return false;
      if (!String(p.lyrics || '').trim()) return false;
      vistos.add(cliente);
      return true;
    });
}

/** Tira o que já falhou nesta mesma rodada: senão os que não têm jeito travam o começo da fila. */
export function semOsDestaRodada(pedidos, inicio) {
  const t = Date.parse(inicio || '');
  return Number.isFinite(t) ? pedidos.filter((p) => !((Date.parse(p.sunoErrorAt || 0) || 0) >= t)) : pedidos;
}

/** Mesmo pedido de geração que o painel faz: a letra e as tags já salvas (ou as do estilo). */
export function payloadDoPedido(p) {
  const tags = String(p?.sunoPrompt || '').trim() || buildSunoPayload(p).tags;
  return { prompt: p.lyrics, tags };
}
