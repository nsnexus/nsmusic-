// Chamada à API da Kie com endereço reserva.
//
// 08/12/2026 ~18h: o domínio kie.ai saiu do ar por um problema no registrador (DNS não resolvia,
// a Cloudflare devolvia 530). Os servidores da Kie seguiam no ar e a própria Kie divulgou o
// endereço reserva https://kieai.erweima.ai (mesma chave). Sem isso, toda geração caía — e a
// Salpx, que revende a Kie, caiu junto.
//
// Igual ao fetch: tenta o endereço normal; se ele não resolver (erro de rede) ou vier 530/1016
// (origem inalcançável na Cloudflare), repete a MESMA chamada no reserva. Quando o kie.ai voltar,
// volta sozinho a usar o normal. Timeout (AbortError) não troca de endereço: a Kie pode estar só lenta.

export const KIE_API = 'https://api.kie.ai';
export const KIE_API_RESERVA = 'https://kieai.erweima.ai';

function reserva(url) {
  const u = String(url);
  return u.startsWith(KIE_API) ? KIE_API_RESERVA + u.slice(KIE_API.length) : null;
}

export async function fetchKie(url, init, fetchImpl = fetch) {
  const alternativo = reserva(url);
  try {
    const res = await fetchImpl(url, init);
    if (alternativo && (res.status === 530 || res.status === 1016)) {
      console.warn('[kie] api.kie.ai inalcançável (HTTP', res.status, ') — usando o endereço reserva');
      return fetchImpl(alternativo, init);
    }
    return res;
  } catch (err) {
    if (!alternativo || err?.name === 'AbortError' || err?.name === 'TimeoutError') throw err;
    console.warn('[kie] api.kie.ai não respondeu (', err?.message, ') — usando o endereço reserva');
    return fetchImpl(alternativo, init);
  }
}
