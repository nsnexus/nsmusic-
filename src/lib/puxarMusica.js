// "Puxar música de outro pedido" (painel admin, 14/12/2026).
//
// Caso que motivou: o cliente pagou o Pacote Família num pedido que nunca gerou música e depois
// criou outro pedido, que gerou a música mas ficou sem pagar. Sem acesso à VPS, o dono precisava de
// um jeito de juntar os dois pelo painel. O pedido PAGO fica sendo o oficial (pagamento, pacote e
// fotos ficam onde estão); dele só mudam a música, a letra e o telefone (se faltar). O outro pedido
// é arquivado (deletedAt), sem apagar nada.
//
// Só copia de pedido NÃO pago: puxar a música de um pedido pago deixaria dois pedidos pagos com a
// mesma música e um deles arquivado — isso é outro caso e o dono resolve olhando.

import { pedidoTemMusica, estaPago } from './pedidoTemMusica.js';

export function validarPuxarMusica(destino, origem, { substituir = false } = {}) {
  if (!destino) return { ok: false, status: 404, error: 'Pedido não encontrado.' };
  if (!origem) return { ok: false, status: 404, error: 'Não achei o outro pedido. Confira o número.' };
  if (origem.id === destino.id) return { ok: false, status: 400, error: 'É o mesmo pedido.' };
  if (origem.deletedAt) return { ok: false, status: 409, error: 'O outro pedido já está arquivado.' };
  if (!pedidoTemMusica(origem) || !(origem.audioFiles?.length || origem.audioUrl)) {
    return { ok: false, status: 409, error: 'O outro pedido ainda não tem música pronta.' };
  }
  if (estaPago(origem)) {
    return { ok: false, status: 409, error: 'O outro pedido também está pago. Esse caso precisa ser resolvido olhando os dois.' };
  }
  if (!substituir && (destino.audioFiles?.length || destino.audioUrl)) {
    return { ok: false, status: 409, error: 'Este pedido já tem música. Marque "substituir" para trocar pela do outro pedido.', precisaSubstituir: true };
  }
  return { ok: true };
}

/** Campos a gravar no pedido de destino (o pago). */
export function atualizacaoPuxarMusica(destino, origem, agora = new Date()) {
  const iso = agora.toISOString();
  const campos = {
    lyrics: origem.lyrics || destino.lyrics || '',
    audioUrl: origem.audioUrl || (origem.audioFiles || [])[0] || null,
    audioFiles: [...(origem.audioFiles || [])],
    audioIds: [...(origem.audioIds || [])],
    coverUrl: origem.coverUrl || destino.coverUrl || null,
    sunoTaskId: origem.sunoTaskId || null,
    sunoProvider: origem.sunoProvider || null,
    sunoGenerationCount: Math.max(Number(origem.sunoGenerationCount) || 0, Number(destino.sunoGenerationCount) || 0, 1),
    sunoRequestedAt: origem.sunoRequestedAt || null,
    sunoError: null,
    musicStyle: origem.musicStyle || destino.musicStyle || '',
    musicMood: origem.musicMood || destino.musicMood || '',
    voiceType: origem.voiceType || destino.voiceType || '',
    productionStatus: 'AUDIO_GERADO',
    audioArchivedAt: origem.audioArchivedAt || null,
    audioArchiving: false,
    musicReadyAt: origem.musicReadyAt || iso,
    musicaPuxadaDe: origem.id,
    musicaPuxadaEm: iso,
    updatedAt: iso,
  };
  if (Array.isArray(origem.audioHistory) && origem.audioHistory.length) campos.audioHistory = origem.audioHistory;
  if (!String(destino.customerPhone || '').replace(/\D/g, '') && origem.customerPhone) campos.customerPhone = origem.customerPhone;
  return campos;
}

/** Campos a gravar no pedido de origem (o que é arquivado). */
export function atualizacaoArquivarOrigem(destino, agora = new Date()) {
  const iso = agora.toISOString();
  return { deletedAt: iso, unificadoNo: destino.id, updatedAt: iso };
}
