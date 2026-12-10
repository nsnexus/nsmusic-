// Diagnóstico completo de uma voz clonada na Kie (painel do pedido, botão "Verificar voz").
//
// 10/12/2026: todas as vozes passaram a dar "indisponível" no check-voice e a geração com voz
// clonada falhava com 502. O sistema guarda como Voice ID o taskId da frase de verificação (como a
// documentação da Kie mandava); outra documentação da mesma API diz que o ID da voz vem no
// resultado da criação (data.voiceId). Este módulo pergunta à Kie tudo o que ela sabe sobre o ID
// salvo, testa no check-voice cada outro ID que aparecer e devolve qual funciona — sem gerar
// música e sem gastar crédito de música.

import { mensagemDeVozExpirada } from './kieVoiceApi.js';

const ID_VOZ = /^[A-Za-z0-9_-]{16,80}$/;

/** Junta, sem repetir, todo valor com cara de ID de voz encontrado nos campos conhecidos. */
export function idsCandidatos(respostas, idAtual) {
  const achados = [];
  const olhar = (obj, profundidade = 0) => {
    if (!obj || typeof obj !== 'object' || profundidade > 4) return;
    for (const [chave, valor] of Object.entries(obj)) {
      if (typeof valor === 'string' && /voice_?id|persona_?id|resultUrls/i.test(chave) && ID_VOZ.test(valor.trim())) achados.push(valor.trim());
      else if (Array.isArray(valor) && /resultUrls|voice_?ids?/i.test(chave)) valor.forEach((v) => typeof v === 'string' && ID_VOZ.test(v.trim()) && achados.push(v.trim()));
      else if (chave === 'resultJson' && typeof valor === 'string') {
        try { olhar(JSON.parse(valor), profundidade + 1); } catch { /* resultJson não é JSON */ }
      } else if (valor && typeof valor === 'object') olhar(valor, profundidade + 1);
    }
  };
  respostas.forEach((r) => olhar(r));
  return [...new Set(achados)].filter((id) => id !== idAtual);
}

/** Resposta da Kie encurtada para mostrar no painel (textos longos cortados). */
export function resumoParaTela(valor, profundidade = 0) {
  if (valor == null) return valor;
  if (typeof valor === 'string') {
    if (profundidade > 0 && valor.startsWith('{')) {
      try { return resumoParaTela(JSON.parse(valor), profundidade + 1); } catch { /* segue como texto */ }
    }
    return valor.length > 160 ? `${valor.slice(0, 160)}…` : valor;
  }
  if (Array.isArray(valor)) return valor.slice(0, 5).map((v) => resumoParaTela(v, profundidade + 1));
  if (typeof valor === 'object' && profundidade < 5) {
    return Object.fromEntries(Object.entries(valor).slice(0, 40).map(([k, v]) => [k, resumoParaTela(v, profundidade + 1)]));
  }
  return valor;
}

/**
 * @param {string} idAtual Voice ID salvo no pedido.
 * @param {{ consultar: (caminho: string) => Promise<object>, checarVoz: (id: string) => Promise<boolean|null> }} kie
 */
export async function investigarVoz(idAtual, kie) {
  const consultas = {};
  for (const [nome, caminho] of [
    ['tarefa', `jobs/recordInfo?taskId=${encodeURIComponent(idAtual)}`],
    ['registroDeVoz', `voice/record-info?taskId=${encodeURIComponent(idAtual)}`],
  ]) {
    try { consultas[nome] = await kie.consultar(caminho); }
    catch (err) { consultas[nome] = { erro: `código ${err?.providerCode || err?.status || '?'}: ${String(err?.message || '').slice(0, 120)}` }; }
  }
  const candidatos = [];
  for (const id of idsCandidatos(Object.values(consultas), idAtual).slice(0, 4)) {
    let disponivel = null;
    try { disponivel = await kie.checarVoz(id); } catch { disponivel = null; }
    candidatos.push({ id, disponivel });
  }
  return {
    candidatos,
    // A Kie diz que a voz expirou: o cliente precisa renovar (ler uma frase nova), não adianta trocar ID.
    expirada: mensagemDeVozExpirada(consultas.registroDeVoz),
    idCorreto: candidatos.find((c) => c.disponivel === true)?.id || null,
    respostasDaKie: resumoParaTela(consultas),
  };
}
