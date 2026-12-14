import { describe, it, expect } from 'vitest';
import { validarPuxarMusica, atualizacaoPuxarMusica, atualizacaoArquivarOrigem } from '@/lib/puxarMusica';
import { pedidoTemMusica, cobrancaExigeMusica } from '@/lib/pedidoTemMusica';

const pago = { id: 'pago1', orderNumber: 'NS-A', paymentStatus: 'PAGAMENTO_APROVADO', paidSku: 'combo_familia', productionStatus: 'ETAPA_2', customerPhone: '', slideshowImages: ['f.jpg'] };
const comMusica = {
  id: 'novo1', orderNumber: 'NS-B', paymentStatus: 'AGUARDANDO_PAGAMENTO', productionStatus: 'AUDIO_GERADO',
  lyrics: 'letra', audioFiles: ['https://r2/a1.mp3', 'https://r2/a2.mp3'], audioIds: ['x', 'y'], audioUrl: 'https://r2/a1.mp3',
  sunoTaskId: 'task1', sunoProvider: 'kie', sunoGenerationCount: 1, musicStyle: 'Samba', voiceType: 'dueto', customerPhone: '47999311776',
};

describe('validarPuxarMusica', () => {
  it('aceita o caso do pacote pago sem música e a música em pedido não pago', () => {
    expect(validarPuxarMusica(pago, comMusica)).toEqual({ ok: true });
  });
  it('recusa o mesmo pedido, origem sem música, origem paga e origem arquivada', () => {
    expect(validarPuxarMusica(pago, pago).ok).toBe(false);
    expect(validarPuxarMusica(pago, { ...comMusica, audioFiles: [], audioUrl: null, productionStatus: 'ETAPA_2', sunoTaskId: null }).status).toBe(409);
    expect(validarPuxarMusica(pago, { ...comMusica, paymentStatus: 'PAGO' }).error).toMatch(/também está pago/);
    expect(validarPuxarMusica(pago, { ...comMusica, deletedAt: '2026-12-14' }).error).toMatch(/arquivado/);
    expect(validarPuxarMusica(pago, null).status).toBe(404);
  });
  it('pede confirmação para substituir música que o destino já tem', () => {
    const destino = { ...pago, audioFiles: ['https://r2/velha.mp3'] };
    expect(validarPuxarMusica(destino, comMusica)).toMatchObject({ ok: false, precisaSubstituir: true });
    expect(validarPuxarMusica(destino, comMusica, { substituir: true })).toEqual({ ok: true });
  });
});

describe('atualizacaoPuxarMusica', () => {
  const agora = new Date('2026-12-14T20:30:00Z');
  it('copia música, letra e telefone, sem tocar em pagamento nem fotos', () => {
    const u = atualizacaoPuxarMusica(pago, comMusica, agora);
    expect(u).toMatchObject({ lyrics: 'letra', audioFiles: comMusica.audioFiles, audioUrl: 'https://r2/a1.mp3', sunoTaskId: 'task1', productionStatus: 'AUDIO_GERADO', customerPhone: '47999311776', musicaPuxadaDe: 'novo1' });
    for (const k of ['paymentStatus', 'paidSku', 'paidAmount', 'slideshowImages', 'hasVideoAccess']) expect(u).not.toHaveProperty(k);
  });
  it('não troca o telefone que o pedido pago já tem', () => {
    expect(atualizacaoPuxarMusica({ ...pago, customerPhone: '11999990000' }, comMusica, agora)).not.toHaveProperty('customerPhone');
  });
  it('arquiva a origem apontando para o destino', () => {
    expect(atualizacaoArquivarOrigem(pago, agora)).toEqual({ deletedAt: agora.toISOString(), unificadoNo: 'pago1', updatedAt: agora.toISOString() });
  });
});

describe('pedidoTemMusica / cobrancaExigeMusica', () => {
  it('pedido parado na etapa 2 não tem música; gerando ou pronto tem', () => {
    expect(pedidoTemMusica({ productionStatus: 'ETAPA_2' })).toBe(false);
    expect(pedidoTemMusica({ productionStatus: 'LETRA_GERADA', sunoRequestedAt: 'x' })).toBe(true);
    expect(pedidoTemMusica({ extras: { audioFiles: ['a'] } })).toBe(true);
    expect(pedidoTemMusica({ productionStatus: 'AUDIO_GERADO' })).toBe(true);
  });
  it('voz clonada não exige música para pagar', () => {
    expect(cobrancaExigeMusica('combo_voz', {})).toBe(false);
    expect(cobrancaExigeMusica('combo_familia', { isCustomVoice: true })).toBe(false);
    expect(cobrancaExigeMusica('combo_familia', {})).toBe(true);
  });
});
