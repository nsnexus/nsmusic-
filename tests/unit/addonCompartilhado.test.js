import { describe, it, expect, vi } from 'vitest';
import { principalDoBonus, camposLiberarNoPrincipal, camposRevogarNoPrincipal, liberarNoPrincipal, revogarNoPrincipal } from '@/lib/addonCompartilhado';

const bonus = { id: 'bonus1', parentOrderId: 'pai1', isSecondGeneration: true, paidSku: 'segunda_geracao_bonus' };

describe('vídeo comprado no bônus vale para a principal (10/12/2026)', () => {
  it('reconhece só a música bônus (não pedido comum nem geração extra do Pacote Família)', () => {
    expect(principalDoBonus(bonus)).toBe('pai1');
    expect(principalDoBonus({ id: 'x', extras: { parentOrderId: 'pai1', isSecondGeneration: true } })).toBe('pai1');
    expect(principalDoBonus({ id: 'x' })).toBeNull();
    expect(principalDoBonus({ id: 'x', familiaOrderId: 'pai1' })).toBeNull();
    expect(principalDoBonus({ id: 'x', parentOrderId: 'pai1' })).toBeNull();
  });

  it('libera no principal só a flag de acesso, com a marca do bônus', async () => {
    expect(camposLiberarNoPrincipal('video', 'bonus1')).toEqual({ hasVideoAccess: true, videoLiberadoPeloBonus: 'bonus1' });
    const updateOrder = vi.fn();
    expect(await liberarNoPrincipal('video', bonus, {}, { updateOrder })).toBe(true);
    expect(updateOrder).toHaveBeenCalledWith('pai1', { hasVideoAccess: true, videoLiberadoPeloBonus: 'bonus1' }, {});
    expect(await liberarNoPrincipal('video', { id: 'comum' }, {}, { updateOrder })).toBe(false);
  });

  it('estorno no bônus tira o acesso do principal só se veio dele e o principal não pagou o próprio', async () => {
    expect(camposRevogarNoPrincipal('video', { videoLiberadoPeloBonus: 'bonus1' }, 'bonus1')).toEqual({ hasVideoAccess: false, videoLiberadoPeloBonus: null });
    expect(camposRevogarNoPrincipal('video', { videoLiberadoPeloBonus: 'bonus1', videoAddonPaid: true }, 'bonus1')).toEqual({ videoLiberadoPeloBonus: null });
    expect(camposRevogarNoPrincipal('video', { videoLiberadoPeloBonus: 'bonus1', paidSku: 'combo' }, 'bonus1')).toEqual({ videoLiberadoPeloBonus: null });
    expect(camposRevogarNoPrincipal('video', { hasVideoAccess: true }, 'bonus1')).toBeNull();
    const updateOrder = vi.fn();
    const getOrder = vi.fn(async () => ({ id: 'pai1', hasVideoAccess: true, videoLiberadoPeloBonus: 'bonus1' }));
    expect(await revogarNoPrincipal('video', bonus, {}, { getOrder, updateOrder })).toBe(true);
    expect(updateOrder).toHaveBeenCalledWith('pai1', { hasVideoAccess: false, videoLiberadoPeloBonus: null }, {});
  });

  it('retrospectiva segue a mesma regra', () => {
    expect(camposLiberarNoPrincipal('retrospectiva', 'bonus1')).toEqual({ hasRetrospectivaAccess: true, retrospectivaLiberadaPeloBonus: 'bonus1' });
  });
});
