// Impressão digital do áudio atual de um pedido: muda quando uma versão nova é gravada.
//
// Entra como `&v=` nas URLs do proxy no formato `?orderId=X&faixa=N`. Essa URL não muda quando sai uma
// versão nova (o servidor resolve o arquivo atual), mas o proxy responde com cache de 24 h: sem a
// assinatura, quem já tinha tocado ou baixado a faixa recebia a versão ANTIGA do próprio navegador
// depois de um ajuste (caso de 05/12/2026: ajuste de ritmo gerado, o download trazia a anterior).
// Sem dependências: é usada no servidor e no navegador.
export function assinaturaAudio(p) {
  const faixas = (Array.isArray(p?.audioFiles) ? p.audioFiles.filter(Boolean) : []).concat(p?.audioUrl ? [p.audioUrl] : []);
  let h = 5381;
  for (const c of faixas.join('|')) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return faixas.length ? h.toString(36) : '';
}
