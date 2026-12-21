// Envio longo pelos chips (músicas em áudio/MP3 + textos), uma música por requisição.
//
// A Cloudflare corta o trabalho em segundo plano uns 30 s depois da resposta. Uma música de 4 min
// em áudio leva de 10 a 20 s para a Evolution converter e mandar — então a segunda música e o texto
// final nunca saíam (21/12/2026: cliente recebeu só a 1ª música). Aqui cada requisição manda no
// máximo UMA música; o resto segue numa requisição nova para o próprio site
// (/api/whatsapp/frota/continuar/[segredo]), que tem outros ~30 s. É o mesmo truque do número ADM
// (src/lib/whatsappAdm.js:continuarEmOutraRequisicao).

import { carregarFrota, responderMidiaPeloChip, responderPeloChip, presencaPeloChip } from './frotaWhatsapp.js';
import { isAllowedMediaUrl } from './proxyAllowlist.js';
import { DOMINIO_CANONICO } from './siteUrl.js';
import { dormir, entre } from './humanizar.js';

export const MAX_ETAPAS = 6;
const MAX_TEXTO = 2000;

const ehMidia = (e) => e?.tipo === 'audio' || e?.tipo === 'documento';

/**
 * O corpo da continuação vem de fora (mesmo protegido pelo segredo): só passa arquivo de domínio
 * conhecido e texto de tamanho razoável.
 */
export function etapasValidas(lista) {
  return (Array.isArray(lista) ? lista : [])
    .filter((e) => {
      if (ehMidia(e)) {
        const url = String(e.url || '');
        return isAllowedMediaUrl(url) || url.startsWith(`${DOMINIO_CANONICO}/`);
      }
      return e?.tipo === 'texto' && typeof e.texto === 'string' && e.texto.trim();
    })
    .slice(0, MAX_ETAPAS)
    .map((e) => (ehMidia(e)
      ? { tipo: e.tipo, url: String(e.url), fileName: String(e.fileName || 'NS-Music.mp3').slice(0, 80) }
      : { tipo: 'texto', texto: e.texto.slice(0, MAX_TEXTO) }));
}

async function passarAdiante(env, telefone, etapas, reserva, fetchImpl) {
  try {
    const { frota } = await carregarFrota(env);
    if (!frota?.segredo) return false;
    const res = await fetchImpl(`${DOMINIO_CANONICO}/api/whatsapp/frota/continuar/${encodeURIComponent(frota.segredo)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ telefone, etapas, reserva }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch (e) {
    console.warn('[envioEmEtapas] Não deu para passar o resto do envio adiante:', e?.name);
    return false;
  }
}

/**
 * Manda as etapas em ordem. Se uma música falhar, manda o texto `reserva` (os links) uma vez e pula
 * as outras músicas — os textos que vêm depois continuam saindo. Nunca lança.
 *
 * @returns {Promise<{enviadas: number, falhou: boolean, adiante: boolean}>}
 */
export async function enviarEmEtapas(env, telefone, etapas, { evoBase, reserva = '', fetchImpl = fetch } = {}) {
  let enviadas = 0;
  let falhou = false;
  let midiaNestaRequisicao = false;
  const lista = Array.isArray(etapas) ? etapas : [];
  for (let i = 0; i < lista.length; i++) {
    const etapa = lista[i];
    try {
      if (ehMidia(etapa)) {
        if (falhou) continue;
        if (midiaNestaRequisicao && await passarAdiante(env, telefone, lista.slice(i), reserva, fetchImpl)) {
          return { enviadas, falhou, adiante: true };
        }
        midiaNestaRequisicao = true;
        const r = await responderMidiaPeloChip(env, telefone, etapa, { evoBase });
        if (r?.success) {
          enviadas += 1;
        } else {
          falhou = true;
          console.warn('[envioEmEtapas] Música não saiu:', r?.error);
          if (reserva) await responderPeloChip(env, telefone, reserva, { evoBase });
        }
      } else if (etapa?.tipo === 'texto' && etapa.texto) {
        await presencaPeloChip(env, telefone, 'composing', { evoBase }).catch(() => false);
        await dormir(entre(900, 1600));
        await responderPeloChip(env, telefone, etapa.texto, { evoBase });
      }
    } catch (e) {
      console.warn('[envioEmEtapas] Etapa falhou:', e?.message);
    }
  }
  return { enviadas, falhou, adiante: false };
}
