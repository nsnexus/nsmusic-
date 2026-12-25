import { describe, it, expect, vi } from 'vitest';

const store = {};
vi.mock('@/lib/supabaseDb.js', () => ({ getOrder: async (id) => store[id], updateOrder: async (id, m) => { store[id] = { ...store[id], ...m }; } }));

const { letraPendente, aplicarAjustePago, limparVoz } = await import('@/lib/ajustePago.js');
const { letraComparavel } = await import('@/lib/agentTools.js');

const velha = '[Verso]\nTaisa, minha flor, hoje eu canto pra você';
const nova = velha.replace('Taisa', 'Taísa');
const agora = new Date().toISOString();
const base = { id: 'p1', lyrics: velha, paymentStatus: 'PAGO' };

describe('letra pedida antes de trocar o ritmo', () => {
  it('acento conta como mudança', () => {
    expect(letraComparavel(nova)).not.toBe(letraComparavel(velha));
    expect(letraComparavel('Olá,  Ana!')).toBe(letraComparavel('olá ana'));
  });

  it('vale por 24 h e some quando já é a letra da música', () => {
    expect(letraPendente({ ...base, ajusteLetraProposta: { letra: nova, instrucao: 'Taísa', criadoEm: agora } })).toEqual({ letra: nova, instrucao: 'Taísa' });
    expect(letraPendente({ ...base, ajusteLetraProposta: { letra: nova, criadoEm: '2026-01-01T00:00:00Z' } })).toBeNull();
    expect(letraPendente({ ...base, lyrics: nova, ajusteLetraProposta: { letra: nova, criadoEm: agora } })).toBeNull();
    expect(letraPendente(base)).toBeNull();
  });

  it('um pagamento só grava ritmo E letra', async () => {
    store.p1 = { ...base, ajusteLetraProposta: { letra: nova, criadoEm: agora }, ajustesPendentes: { TX: { tipo: 'ritmo', estilo: 'Sertanejo', letra: nova, instrucao: 'Taísa', valor: 1.99 } } };
    const regerarMusica = vi.fn(async () => ({ ok: true, taskId: 't' }));
    await aplicarAjustePago(store.p1, 'TX', { transaction_amount: 1.99 }, {}, { regerarMusica, reservarExecucao: async () => true, avisarDono: async () => {}, avisarCliente: async () => {} });
    expect(regerarMusica).toHaveBeenCalledOnce();
    expect(regerarMusica.mock.calls[0][0].lyrics).toBe(nova);
    expect(regerarMusica.mock.calls[0][1]).toMatchObject({ novoEstilo: 'Sertanejo', manterBatida: false });
    expect(store.p1).toMatchObject({ lyrics: nova, ajusteLetraProposta: null });
    expect(store.p1.ajustesAplicados[0].instrucao).toBe('Taísa');
  });
});

describe('ajuste pago de voz', () => {
  it('entende como a pessoa escreve', () => {
    expect(['voz de mulher', 'Masculina', 'dueto', 'homem e mulher', 'grave'].map(limparVoz)).toEqual(['feminina', 'masculina', 'dueto', 'dueto', '']);
  });
  it('grava com a voz nova e registra o que foi pedido', async () => {
    store.p1 = { ...base, voiceType: 'dueto', ajustesPendentes: { TX: { tipo: 'voz', voz: 'feminina', valor: 1.99 } } };
    const regerarMusica = vi.fn(async () => ({ ok: true, taskId: 't' }));
    await aplicarAjustePago(store.p1, 'TX', { transaction_amount: 1.99 }, {}, { regerarMusica, reservarExecucao: async () => true, avisarDono: async () => {}, avisarCliente: async () => {} });
    expect(regerarMusica.mock.calls[0][1]).toMatchObject({ novaVoz: 'feminina', novoEstilo: null, manterBatida: false, pago: true });
    expect(store.p1.ajustesAplicados[0]).toMatchObject({ tipo: 'voz', voz: 'feminina', ok: true });
  });
});
