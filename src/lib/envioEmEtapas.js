// Envio longo pelos chips (músicas em áudio/MP3 + textos), com as músicas saindo TODAS JUNTAS.
//
// A Cloudflare corta o trabalho em segundo plano uns 30 s depois da resposta, e uma música de 4 min
// em áudio leva de 10 a 20 s para a Evolution converter e mandar. Uma atrás da outra não cabia: o
// cliente recebia só a primeira (21 e 22/12/2026). Agora o envio vai para uma requisição nova no
// próprio site (/api/whatsapp/frota/continuar/[segredo]), com os ~30 s inteiros, e lá as músicas são
// pedidas à Evolution ao mesmo tempo; os textos saem depois.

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

// Intervalo entre os pedidos à Evolution: não espera a música anterior terminar, só mantém a ordem.
const INTERVALO_ENTRE_MUSICAS_MS = 600;

/**
 * Manda as etapas: as músicas seguidas saem ao mesmo tempo, os textos na ordem. Se alguma música
 * falhar, manda o texto `reserva` (os links) uma vez. Nunca lança.
 *
 * Com 2 músicas ou mais, passa o envio inteiro para uma requisição nova (`direto: false`); se não der,
 * manda daqui mesmo.
 *
 * @returns {Promise<{enviadas: number, falhou: boolean, adiante: boolean}>}
 */
export async function enviarEmEtapas(env, telefone, etapas, { evoBase, reserva = '', fetchImpl = fetch, direto = false } = {}) {
  let enviadas = 0;
  let falhou = false;
  const lista = Array.isArray(etapas) ? etapas : [];
  if (!direto && lista.filter(ehMidia).length > 1 && await passarAdiante(env, telefone, lista, reserva, fetchImpl)) {
    return { enviadas, falhou, adiante: true };
  }

  const mandarMidia = async (etapa, ordem) => {
    try {
      if (ordem) await dormir(ordem * INTERVALO_ENTRE_MUSICAS_MS);
      const r = await responderMidiaPeloChip(env, telefone, etapa, { evoBase });
      if (r?.success) return true;
      console.warn('[envioEmEtapas] Música não saiu:', r?.error);
    } catch (e) {
      console.warn('[envioEmEtapas] Música não saiu:', e?.message);
    }
    return false;
  };

  for (let i = 0; i < lista.length; i++) {
    const etapa = lista[i];
    try {
      if (ehMidia(etapa)) {
        const grupo = [etapa];
        while (ehMidia(lista[i + 1])) grupo.push(lista[++i]);
        const resultados = await Promise.all(grupo.map(mandarMidia));
        enviadas += resultados.filter(Boolean).length;
        if (resultados.includes(false) && !falhou) {
          falhou = true;
          if (reserva) await responderPeloChip(env, telefone, reserva, { evoBase });
        }
      } else if (etapa?.tipo === 'texto' && etapa.texto) {
        Promise.resolve(presencaPeloChip(env, telefone, 'composing', { evoBase })).catch(() => {});
        await dormir(entre(400, 700));
        await responderPeloChip(env, telefone, etapa.texto, { evoBase });
      }
    } catch (e) {
      console.warn('[envioEmEtapas] Etapa falhou:', e?.message);
    }
  }
  return { enviadas, falhou, adiante: false };
}
