// Quem canta cada parte do dueto (28/12/2026). Antes a Suno só recebia "duet male and female,
// alternating verses" e escolhia sozinha: numa música da esposa para o marido, a voz masculina
// cantava as declarações DELA. Agora a letra marca a voz no cabeçalho da seção
// ("[Verso 1 - Voz Feminina]") e, ao enviar, a marca vira o termo em inglês que a Suno entende.
// Fica no colchete, nunca entre parênteses: parênteses a Suno canta.

const MARCA = /^(\s*\[[^\][]*?)\s*[-–—:|,]\s*(voz\s+feminina|voz\s+masculina|(?:as\s+)?duas\s+vozes|vozes\s+juntas|juntos|dueto|female\s+vocals?|male\s+vocals?|male\s+and\s+female\s+duet)\s*\]/gimu;

const tipoDaMarca = (t) => (/femini|^female/i.test(t) ? 'feminina' : /masculin|^male\s+vocal/i.test(t) ? 'masculina' : 'juntos');
const EM_INGLES = { feminina: 'Female Vocal', masculina: 'Male Vocal', juntos: 'Male and Female Duet' };

/** Vozes marcadas na letra, na ordem das seções: ['feminina', 'masculina', 'juntos']. */
export function vozesDaLetra(letra) {
  return [...String(letra || '').matchAll(MARCA)].map((m) => tipoDaMarca(m[2]));
}

/**
 * Letra e tags prontas para a Suno. Dueto: traduz as marcas e diz quem começa. Qualquer outra voz
 * (ou voz clonada): tira as marcas, senão a música só de mulher ganharia trecho de homem.
 */
export function prepararVozes({ prompt, tags, vozClonada = false }) {
  const vozes = vozesDaLetra(prompt);
  if (vozes.length === 0) return { prompt, tags };
  // "acoustic duet harmony" do sertanejo raiz é o arranjo, não a escolha de dueto.
  const ehDueto = !vozClonada && /duet male and female|\bdueto\b|male and female (?:duet|vocal)/i.test(String(tags || ''));
  if (!ehDueto) return { prompt: String(prompt).replace(MARCA, '$1]'), tags };
  const primeira = vozes.find((v) => v !== 'juntos');
  const comeca = primeira ? `, ${primeira === 'feminina' ? 'female' : 'male'} vocalist sings first` : '';
  return {
    prompt: String(prompt).replace(MARCA, (_t, inicio, voz) => `${inicio} - ${EM_INGLES[tipoDaMarca(voz)]}]`),
    tags: /vocalist sings first/i.test(tags) ? tags : `${tags}${comeca}`,
  };
}

export const ehDueto = (voz) => String(voz || '').toLowerCase().trim() === 'dueto';

/** Regras do dueto para a IA que escreve a letra. */
export function regrasDoDueto({ sender = 'quem dedica', recipient = 'a pessoa homenageada', rel = '' } = {}) {
  return `REGRAS DO DUETO (uma voz masculina e uma feminina):
   - Marque quem canta DENTRO do colchete de cada seção, exatamente assim: "[Verso 1 - Voz Feminina]", "[Verso 2 - Voz Masculina]", "[Refrão - Juntos]". Toda seção leva uma marca, e só estas três existem: Voz Feminina, Voz Masculina, Juntos.
   - Descubra se ${sender} é homem ou mulher pelo nome, pela relação ("${rel}") e pela história. Exemplo: a música é para o MARIDO, então quem dedica é a esposa e a voz dela é a FEMININA. O nome e a história valem mais que a suposição.
   - A voz de ${sender} COMEÇA a música e canta tudo o que é declaração, lembrança ou sentimento de ${sender}: Verso 1, Pré-Refrão e Ponte. Nunca ponha essas falas na outra voz.
   - Se for um CASAL: o Verso 2 é da outra voz, como resposta de ${recipient} com carinho por ${sender}. Ela fala do amor pelos dois e nunca elogia a si mesma, e não inventa fatos que não estão na história.
   - Se NÃO for casal: a outra voz canta o Verso 2 também homenageando ${recipient}, sem fingir ser ${recipient}.
   - Refrão e Refrão Final são "Juntos", com palavras que façam sentido na boca dos dois.
   - Confira a concordância: na voz feminina "eu sou grata", na masculina "eu sou grato". Quem chama o outro de "meu marido", "minha esposa", "meu pai" tem que estar na voz certa.`;
}

export const ESTRUTURA_DUETO = `[Verso 1 - (voz de quem dedica)]
[Pré-Refrão - (voz de quem dedica)]
[Refrão - Juntos]
[Verso 2 - (a outra voz)]
[Ponte - (voz de quem dedica)]
[Refrão Final - Juntos]
(troque o que está entre parênteses por Voz Feminina ou Voz Masculina, sem parênteses)`;
