// Vídeo e retrospectiva comprados valem para a música principal E para a bônus (regra do dono).
// O bônus já herdava do principal (camposDoBonus / temAcessoVideo(pedido, pai)), mas o contrário
// não existia: o cliente que comprava o vídeo pela página da música bônus não tinha o vídeo
// liberado na principal (10/12/2026). Aqui o add-on pago no bônus libera também o principal —
// só a flag de acesso (nunca paymentStatus), com a marca de onde veio, para o estorno desfazer.

import { skuGrantsVideoAccess, skuGrantsRetrospectivaAccess } from './pricing.js';

const CAMPOS = {
  video: { acesso: 'hasVideoAccess', pago: 'videoAddonPaid', marca: 'videoLiberadoPeloBonus', skuDaAcesso: skuGrantsVideoAccess },
  retrospectiva: { acesso: 'hasRetrospectivaAccess', pago: 'retrospectivaAddonPaid', marca: 'retrospectivaLiberadaPeloBonus', skuDaAcesso: skuGrantsRetrospectivaAccess },
};

const ler = (o, campo) => (o ? (o[campo] ?? o.extras?.[campo]) : undefined);

/** Id do pedido principal quando `pedido` é a música bônus (2ª geração); senão null. */
export function principalDoBonus(pedido) {
  if (!pedido) return null;
  const pai = ler(pedido, 'parentOrderId');
  const ehBonus = ler(pedido, 'isSecondGeneration') || ler(pedido, 'paidSku') === 'segunda_geracao_bonus'
    || ['segunda_geracao', 'segunda_musica'].includes(ler(pedido, 'origem'));
  return pai && ehBonus ? String(pai) : null;
}

/** Campos a gravar no principal para liberar o add-on pago no bônus. */
export function camposLiberarNoPrincipal(tipo, bonusId) {
  const c = CAMPOS[tipo];
  return c ? { [c.acesso]: true, [c.marca]: bonusId } : null;
}

/** O principal só perde o acesso no estorno se ganhou dele por este bônus e não pagou o próprio. */
export function camposRevogarNoPrincipal(tipo, principal, bonusId) {
  const c = CAMPOS[tipo];
  if (!c || !principal || String(ler(principal, c.marca) || '') !== String(bonusId)) return null;
  if (ler(principal, c.pago) || c.skuDaAcesso(ler(principal, 'paidSku'))) return { [c.marca]: null };
  return { [c.acesso]: false, [c.marca]: null };
}

export async function liberarNoPrincipal(tipo, bonus, env = {}, deps = {}) {
  const principalId = principalDoBonus(bonus);
  const campos = principalId && camposLiberarNoPrincipal(tipo, bonus.id);
  if (!campos) return false;
  const { updateOrder } = deps.updateOrder ? deps : await import('./supabaseDb.js');
  try {
    await updateOrder(principalId, campos, env);
    return true;
  } catch (err) {
    console.warn(`[addonCompartilhado] ${tipo} pago no bônus não foi liberado no principal:`, err?.message);
    return false;
  }
}

export async function revogarNoPrincipal(tipo, bonus, env = {}, deps = {}) {
  const principalId = principalDoBonus(bonus);
  if (!principalId) return false;
  const { getOrder, updateOrder } = deps.getOrder ? deps : await import('./supabaseDb.js');
  try {
    const campos = camposRevogarNoPrincipal(tipo, await getOrder(principalId, env), bonus.id);
    if (!campos) return false;
    await updateOrder(principalId, campos, env);
    return true;
  } catch (err) {
    console.warn(`[addonCompartilhado] Estorno do ${tipo} do bônus não revogou o principal:`, err?.message);
    return false;
  }
}
