import { describe, it, expect } from 'vitest';
import { getPriceForSku, skuGrantsVideoAccess, skuGrantsCartaAccess, skuGrantsRetrospectivaAccess, skuGrantsKaraokeAccess, skuApprovesMusic, SKU_PRICES, geracoesExtrasDoSku, GERACOES_INCLUIDAS_POR_COMPRA } from '@/lib/pricing';
import { deliveryPackages } from '@/lib/deliveryPackages';

// Catálogo único de preços no servidor (ver C-05 no AUDIT_REPORT.md).

describe('getPriceForSku', () => {
  it('retorna o preço de catálogo para cada SKU conhecido', () => {
    expect(getPriceForSku('audio_only')).toBe(9.99);
    expect(getPriceForSku('ajuste_musica')).toBe(1.99);
    expect(getPriceForSku('combo')).toBe(16.90);
    expect(getPriceForSku('video_addon')).toBe(6.90);
    expect(getPriceForSku('playback_addon')).toBe(4.99);
    expect(getPriceForSku('karaoke_addon')).toBe(9.90);
    expect(getPriceForSku('carta_addon')).toBe(3.99);
    expect(getPriceForSku('retrospectiva_addon')).toBe(9.99);
    expect(getPriceForSku('combo_carta')).toBe(13.90);
    expect(getPriceForSku('combo_retrospectiva')).toBe(19.90);
    expect(getPriceForSku('custom_voice_addon')).toBe(14.90);
    expect(getPriceForSku('combo_voz')).toBe(24.90);
  });

  it('retorna null para SKU desconhecido (nunca inventa um preço)', () => {
    expect(getPriceForSku('sku_inexistente')).toBeNull();
    expect(getPriceForSku('')).toBeNull();
    expect(getPriceForSku(undefined)).toBeNull();
  });

  it('não é influenciável por um valor arbitrário — só existe o que está no catálogo', () => {
    expect(Object.keys(SKU_PRICES)).toEqual(['audio_only', 'combo', 'video_addon', 'playback_addon', 'karaoke_addon', 'carta_addon', 'retrospectiva_addon', 'combo_carta', 'combo_retrospectiva', 'custom_voice_addon', 'combo_voz', 'recovery_combo_24h', 'recovery_combo_48h', 'segunda_musica', 'combo_familia', 'ajuste_musica']);
  });
});

describe('skuGrantsCartaAccess / skuGrantsRetrospectivaAccess', () => {
  it('pacotes novos concedem os itens cumulativos apresentados na compra', () => {
    expect(skuGrantsCartaAccess('combo_carta')).toBe(true);
    expect(skuGrantsCartaAccess('combo_retrospectiva')).toBe(true);
    expect(skuGrantsCartaAccess('combo')).toBe(true);
    expect(skuGrantsVideoAccess('combo_retrospectiva')).toBe(true);
    expect(skuGrantsRetrospectivaAccess('combo_retrospectiva')).toBe(true);
    expect(skuGrantsRetrospectivaAccess('combo_carta')).toBe(false);
  });

  it('add-ons isolados e audio_only não concedem nenhum dos dois', () => {
    expect(skuGrantsCartaAccess('carta_addon')).toBe(false);
    expect(skuGrantsRetrospectivaAccess('retrospectiva_addon')).toBe(false);
    expect(skuGrantsCartaAccess('audio_only')).toBe(false);
  });
});

describe('pacote Minha Voz', () => {
  it('leva junto retrospectiva, vídeo e carta; a voz avulsa não', () => {
    for (const libera of [skuGrantsVideoAccess, skuGrantsCartaAccess, skuGrantsRetrospectivaAccess]) {
      expect(libera('combo_voz')).toBe(true);
      expect(libera('custom_voice_addon')).toBe(false);
    }
  });
});

describe('skuGrantsVideoAccess', () => {
  it('combo e video_addon concedem acesso a vídeo', () => {
    expect(skuGrantsVideoAccess('combo')).toBe(true);
    expect(skuGrantsVideoAccess('video_addon')).toBe(true);
  });

  it('audio_only não concede acesso a vídeo', () => {
    expect(skuGrantsVideoAccess('audio_only')).toBe(false);
  });

  it('playback_addon isolado não concede acesso a vídeo', () => {
    expect(skuGrantsVideoAccess('playback_addon')).toBe(false);
  });
});

describe('skuApprovesMusic', () => {
  it('audio_only e combo aprovam a música (paymentStatus)', () => {
    expect(skuApprovesMusic('audio_only')).toBe(true);
    expect(skuApprovesMusic('combo')).toBe(true);
  });

  it('combo_carta e combo_retrospectiva também aprovam a música — são combo, não add-on isolado', () => {
    expect(skuApprovesMusic('combo_carta')).toBe(true);
    expect(skuApprovesMusic('combo_retrospectiva')).toBe(true);
  });

  it('video_addon isolado NUNCA aprova a música — ver C-09 no AUDIT_REPORT.md', () => {
    expect(skuApprovesMusic('video_addon')).toBe(false);
  });

  it('playback_addon isolado NUNCA aprova a música — mesma regra do video_addon (C-09)', () => {
    expect(skuApprovesMusic('playback_addon')).toBe(false);
  });

  it('impacto (preço variável, /pagar) também aprova a música — piso é o preço da música', () => {
    expect(skuApprovesMusic('impacto')).toBe(true);
  });

  it('carta_addon isolado NUNCA aprova a música nem concede vídeo (C-09)', () => {
    expect(skuApprovesMusic('carta_addon')).toBe(false);
    expect(skuGrantsVideoAccess('carta_addon')).toBe(false);
  });

  it('karaoke_addon isolado NUNCA aprova a música nem concede vídeo de fotos', () => {
    expect(skuApprovesMusic('karaoke_addon')).toBe(false);
    expect(skuGrantsVideoAccess('karaoke_addon')).toBe(false);
    expect(skuGrantsKaraokeAccess('karaoke_addon')).toBe(true);
    expect(skuGrantsKaraokeAccess('audio_only')).toBe(false);
  });
});

describe('Pacote Família (combo_familia)', () => {
  it('custa 39,90, aprova a música e libera vídeo, carta e retrospectiva', () => {
    expect(getPriceForSku('combo_familia')).toBe(39.90);
    expect(skuApprovesMusic('combo_familia')).toBe(true);
    expect(skuGrantsVideoAccess('combo_familia')).toBe(true);
    expect(skuGrantsCartaAccess('combo_familia')).toBe(true);
    expect(skuGrantsRetrospectivaAccess('combo_familia')).toBe(true);
  });
  it('dá 10 gerações extras, total de 12; os outros pacotes não dão nenhuma', () => {
    expect(geracoesExtrasDoSku('combo_familia')).toBe(10);
    expect(GERACOES_INCLUIDAS_POR_COMPRA + geracoesExtrasDoSku('combo_familia')).toBe(12);
    expect(geracoesExtrasDoSku('combo_retrospectiva')).toBe(0);
    expect(geracoesExtrasDoSku('qualquer')).toBe(0);
  });

  it('mostra 12 gerações ao todo no checkout sem modificar o preço', () => {
    const pacote = deliveryPackages().find((item) => item.sku === 'combo_familia');
    expect(pacote.price).toBe(39.90);
    expect(pacote.geracoesTotal).toBe(12);
    expect(pacote.geracoesIncluidas).toBe(2);
    expect(pacote.geracoesExtras).toBe(10);
    expect(pacote.label).toContain('12 gerações');
    expect(pacote.resumo).toContain('2 incluídas + 10 extras');
    expect(pacote.desc).toContain('12 gerações');
  });
});
