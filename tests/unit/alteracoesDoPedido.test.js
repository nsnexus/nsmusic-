import { describe, it, expect } from 'vitest';
import { montarAlteracoes } from '@/lib/alteracoesDoPedido';

const v = { customerName: 'Ana', lyrics: 'L', sunoPrompt: 'pop', productionStatus: 'AUDIO_GERADO', paymentStatus: 'PENDENTE', audioUrl: 'https://a/1.mp3', audioUrl2: 'https://a/2.mp3', videoUrl: 'https://a/v.mp4', hasVideoAccess: true, hasCartaAccess: false };

describe('Salvar da página do pedido', () => {
  it('liberar um pacote não manda música, status nem letra junto', () => {
    expect(montarAlteracoes(new Set(['hasVideoAccess']), v)).toEqual({ hasVideoAccess: true, videoAddonPaid: true });
  });
  it('tirar um pacote também tira a marca de pago', () => {
    expect(montarAlteracoes(new Set(['hasCartaAccess']), v)).toEqual({ hasCartaAccess: false, cartaAddonPaid: false });
  });
  it('trocar uma faixa manda as duas', () => {
    expect(montarAlteracoes(new Set(['audioUrl2']), v)).toEqual({ audioUrl: v.audioUrl, audioFiles: [v.audioUrl, v.audioUrl2] });
  });
  it('nada mexido, nada enviado', () => expect(montarAlteracoes(new Set(), v)).toEqual({}));
});
