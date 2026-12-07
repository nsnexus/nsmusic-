import { VOICE_TAGS } from './sunoPayload.js';

// Voz (masculina/feminina/dueto) dentro das tags de estilo da Suno, usado pelos botões "Tipo de Voz"
// do painel (src/app/admin/pedidos/[id]/page.jsx).
//
// Caso real 07/12/2026: pedido nascido com voz feminina tinha "…, female lead vocal, woman singing,
// brazilian portuguese lyrics…". O admin escreveu "voz masculina" no começo do campo, mas o fim (fora
// da área visível do input) continuou pedindo mulher, e a Suno obedeceu ao inglês. Além disso, o botão
// "Masculina" tirava só "female lead vocal" e deixava "woman singing" — a troca nunca era completa.

// Tudo que indica gênero de voz, em inglês (o que a Suno lê) e em português (o que o admin digita).
const PADROES_VOZ = [
  /duet male and female vocalists(?:,\s*alternating verses)?(?:,\s*harmonized chorus)?/gi,
  /\b(?:fe)?male\s+lead\s+vocals?\b/gi,
  /\b(?:fe)?male\s+(?:vocals?|vocalists?|singer)\b/gi,
  /\b(?:wo)?man\s+singing\b/gi,
  /\bvoz\s+(?:masculin|feminin)[ao]\b/gi,
];

const MASCULINA = /\b(?:male\s+(?:lead\s+)?(?:vocals?|vocalists?|singer)|man\s+singing|voz\s+masculin[ao])\b/i;
const FEMININA = /\b(?:female\s+(?:lead\s+)?(?:vocals?|vocalists?|singer)|woman\s+singing|voz\s+feminin[ao])\b/i;
const DUETO = /\bduet(?:o)?\b/i;

/** Que voz as tags pedem hoje. `conflito` = masculina e feminina ao mesmo tempo, sem ser dueto. */
export function vozDasTags(tags) {
  const t = String(tags || '');
  const dueto = DUETO.test(t);
  const masculina = MASCULINA.test(t);
  const feminina = FEMININA.test(t);
  return { masculina, feminina, dueto, conflito: masculina && feminina && !dueto };
}

function limpar(t) {
  return t
    .replace(/\s+,/g, ',')
    .replace(/,(\s*,)+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^\s*,\s*/, '')
    .replace(/\s*,\s*$/, '')
    .trim();
}

/**
 * Tira TODA indicação de voz das tags e põe a escolhida (masculina | feminina | dueto | nenhuma),
 * antes de "brazilian portuguese lyrics" quando houver.
 */
export function trocarVozNasTags(tags, tipo) {
  let t = String(tags || '');
  for (const p of PADROES_VOZ) t = t.replace(p, '');
  t = limpar(t);

  const nova = tipo === 'dueto' ? VOICE_TAGS.dueto : VOICE_TAGS[tipo] || '';
  if (!nova) return t;
  if (/brazilian portuguese lyrics/i.test(t)) {
    return limpar(t.replace(/,?\s*brazilian portuguese lyrics/i, `, ${nova}, brazilian portuguese lyrics`));
  }
  return limpar(t ? `${t}, ${nova}` : nova);
}
