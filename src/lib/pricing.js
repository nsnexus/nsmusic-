// Catálogo de preços — fonte única de verdade sobre valores cobrados (ver C-05 no AUDIT_REPORT.md).
// Nenhuma rota de pagamento deve aceitar um valor monetário vindo do corpo da requisição; o valor é
// sempre derivado daqui a partir do SKU.
//
// SKUs usados hoje pelo frontend (criar/page.jsx e entrega/page.jsx, estado `selectedPackage`):
//   - audio_only: só a música (pacote promocional com 2 versões)
//   - combo: música + vídeo, comprados juntos
//   - video_addon: só o add-on de vídeo, para quem já pagou a música separadamente

// Preços dos add-ons definidos pelo dono do estúdio em 03/09/2026: carta 3,99 e retrospectiva 9,99.
// O vídeo foi mantido em 6,90 de propósito — subir pra 6,99 obrigaria a mexer no `combo`
// (9,99 + vídeo), que é o funil principal: sem isso a tela do wizard somaria um valor e a cobrança
// sairia outro.
export const SKU_PRICES = {
  audio_only: 9.99,
  combo: 16.90,
  video_addon: 6.90,
  playback_addon: 4.99,
  karaoke_addon: 9.90,
  carta_addon: 3.99,
  retrospectiva_addon: 9.99,
  // Combos música+carta e música+retrospectiva (pop-up de extras dinâmico, pedido 04/09/2026) —
  // mesma regra do `combo` (música+vídeo): soma simples dos dois preços, sem desconto.
  combo_carta: 13.90,
  combo_retrospectiva: 19.90,
  custom_voice_addon: 14.90,
  combo_voz: 24.90,
  recovery_combo_24h: 9.99,
  recovery_combo_48h: 6.99,
  segunda_musica: 4.99,
  // Pacote Família: música + carta + vídeo + retrospectiva + 10 gerações extras de
  // músicas (novas letras e estilos). As gerações extras ficam no pedido pago (geracoesExtras) e são
  // consumidas por telefone na hora de gerar — ver src/lib/geracoesExtras.js.
  combo_familia: 39.90,
  // Ajuste de música já paga pelo chat de suporte (/suporte): trocar o ritmo ou gravar a letra
  // ajustada. Preço definido pelo dono do estúdio em 25/11/2026. Não aprova música nem libera
  // add-on: só dispara a regeração pendente gravada no pedido (ver src/lib/ajustePago.js).
  ajuste_musica: 1.99,
};

// Cada pagamento principal inclui 2 gerações: a inicial e a segunda de bônus.
export const GERACOES_INCLUIDAS_POR_COMPRA = 2;

// Gerações adicionais compradas em cada SKU. O Pacote Família totaliza 12 (2 incluídas + 10 extras).
export const GERACOES_EXTRAS_POR_SKU = {
  combo_familia: 10,
};

export function geracoesExtrasDoSku(sku) {
  return Object.prototype.hasOwnProperty.call(GERACOES_EXTRAS_POR_SKU, sku) ? GERACOES_EXTRAS_POR_SKU[sku] : 0;
}

// Créditos não vencem. Preço e quantidade ficam aqui para nunca serem aceitos do navegador.
export const CREDIT_PACKAGES = {
  creditos_1: { credits: 1, price: 9.99, label: '1 crédito' },
  creditos_5: { credits: 5, price: 29.90, label: '5 créditos' },
  creditos_10: { credits: 10, price: 49.90, label: '10 créditos' },
  creditos_pos_compra_1: { credits: 1, price: 4.99, label: '1 crédito para a próxima música', postPurchase: true },
};

export function getCreditPackage(sku) {
  return Object.prototype.hasOwnProperty.call(CREDIT_PACKAGES, sku) ? CREDIT_PACKAGES[sku] : null;
}

export function getCreditCostForSku(sku) {
  const costs = { audio_only: 1, video_addon: 1, carta_addon: 0.5, retrospectiva_addon: 1, playback_addon: 1, karaoke_addon: 1, custom_voice_addon: 1, combo_carta: 1.5, combo: 2.5, combo_retrospectiva: 3.5, combo_voz: 2 };
  return Object.prototype.hasOwnProperty.call(costs, sku) ? costs[sku] : null;
}

export function getPriceForSku(sku) {
  const price = SKU_PRICES[sku];
  return typeof price === 'number' ? price : null;
}

// Um SKU "inclui vídeo" quando concede acesso ao add-on de vídeo (ver A-13 no AUDIT_REPORT.md —
// antes disso era decidido por uma heurística de valor, frágil a qualquer cobrança futura de 6.90).
export function skuGrantsVideoAccess(sku) {
  return sku === 'combo' || sku === 'combo_retrospectiva' || sku === 'combo_familia' || sku === 'combo_voz' || sku === 'video_addon' || sku === 'recovery_combo_24h' || sku === 'recovery_combo_48h';
}

// O pacote Minha Voz (combo_voz) leva junto tudo dos pacotes mais baratos: retrospectiva, vídeo e
// carta (decisão do dono, 27/12/2026). A voz avulsa (custom_voice_addon) libera só a voz.
//
// Mesma ideia de skuGrantsVideoAccess, para os combos música+carta e música+retrospectiva.
export function skuGrantsCartaAccess(sku) {
  return sku === 'combo_carta' || sku === 'combo' || sku === 'combo_retrospectiva' || sku === 'combo_familia' || sku === 'combo_voz';
}

export function skuGrantsRetrospectivaAccess(sku) {
  return sku === 'combo_retrospectiva' || sku === 'combo_familia' || sku === 'combo_voz';
}

export function skuGrantsKaraokeAccess(sku) {
  return sku === 'karaoke_addon';
}

export function skuGrantsCustomVoiceAccess(sku) {
  return sku === 'custom_voice_addon' || sku === 'combo_voz';
}

// Um SKU "aprova a música" quando confirma o pagamento principal (paymentStatus). O video_addon
// isolado NUNCA deve alterar paymentStatus (ver C-09 no AUDIT_REPORT.md).
//
// 'impacto' é o único SKU com preço VARIÁVEL (ver /api/payments/create e /pagar) — "pague conforme
// o impacto emocional", nunca abaixo do preço da música (piso validado no servidor, nunca aceito
// do corpo da requisição). Aprova a música como qualquer pagamento do produto principal; o vídeo é
// concedido à parte, por FAIXA de valor pago (ver src/lib/payments.js), não por este SKU sozinho.
export function skuApprovesMusic(sku) {
  return sku === 'audio_only' || sku === 'combo' || sku === 'combo_carta' || sku === 'combo_retrospectiva' || sku === 'combo_familia'
    || sku === 'combo_voz' || sku === 'recovery_combo_24h' || sku === 'recovery_combo_48h' || sku === 'impacto';
}

// Escada de brindes do pagamento por impacto ("pague o quanto quiser", SKU 'impacto').
//
// Pedido do dono do estúdio em 21/09/2026, depois de liberarmos a música inteira antes do
// pagamento: o cliente decide o valor no auge da emoção, então cada faixa acima do mínimo entrega
// um extra a mais. Cumulativa — quem paga a faixa da Retrospectiva leva Carta e Vídeo junto.
//
// Os limiares SÃO os preços dos combos que já existem no catálogo, de propósito: nenhum número
// novo entra no sistema, e a escada bate exatamente com o que os combos cobram no fluxo normal.
//
// O Playback fica FORA da escada por decisão de produto: é um add-on avulso, comprado depois.
//
// Quem chama isto é o servidor, com o valor REALMENTE confirmado pela Efí — nunca com o valor que
// o cliente pediu (ver src/lib/payments.js e C-05 no AUDIT_REPORT.md).
export function brindesPorValorPago(valorPago) {
  const valor = Number(valorPago);
  const vazio = { carta: false, video: false, retrospectiva: false };
  if (!Number.isFinite(valor)) return vazio;

  // Mesma tolerância monetária usada em todo o projeto: nunca `===`, sempre margem de 1 centavo
  // (payments.md). Sem ela, R$ 13,979999 por arredondamento de float perderia o brinde.
  const alcanca = (sku) => {
    const limiar = getPriceForSku(sku);
    return limiar !== null && valor >= limiar - 0.01;
  };

  const retrospectiva = alcanca('combo_retrospectiva');
  const video = retrospectiva || alcanca('combo');
  const carta = video || alcanca('combo_carta');

  return { carta, video, retrospectiva };
}

// As faixas em ordem, para a tela montar os botões sem repetir os limiares à mão.
//
// `destaque` é só rótulo de tela: nunca entra em decisão de preço nem de brinde. O combo
// música+vídeo é o funil principal do estúdio, e o dono pediu (21/09/2026) que ele apareça como o
// mais escolhido, em vez de a tela já vir com o mínimo marcado.
export function faixasDeImpacto() {
  return [
    { sku: 'audio_only', valor: getPriceForSku('audio_only'), ganha: [] },
    { sku: 'combo_carta', valor: getPriceForSku('combo_carta'), ganha: ['Carta Virtual'] },
    { sku: 'combo', valor: getPriceForSku('combo'), ganha: ['Vídeo Homenagem', 'Carta Virtual'], destaque: 'MAIS ESCOLHIDO' },
    { sku: 'combo_retrospectiva', valor: getPriceForSku('combo_retrospectiva'), ganha: ['Retrospectiva', 'Vídeo Homenagem', 'Carta Virtual'] },
  ].filter((f) => f.valor !== null);
}
