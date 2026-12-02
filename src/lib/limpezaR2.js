// Arquivos de música no R2 (binding env.nsmusic_media). Cada geração grava as faixas em
// audios/<id do pedido>/… (ver audioArchive.js). Até 01/12/2026 a limpeza apagava o pedido não pago
// mas deixava as músicas no R2 para sempre — 687 GB, a maior parte sem pedido nenhum ligado.

const PREFIXO = 'audios/';
// id do pedido como aparece no caminho: só letras, números, _ e - (nada de / ou ..).
const ID_SEGURO = /^[A-Za-z0-9_-]{6,80}$/;

async function listarTudo(bucket, prefix) {
  const objetos = [];
  let cursor;
  for (let i = 0; i < 20; i += 1) {
    const r = await bucket.list({ prefix, cursor, limit: 1000 });
    objetos.push(...(r?.objects || []));
    if (!r?.truncated) break;
    cursor = r.cursor;
  }
  return objetos;
}

/** Apaga audios/<orderId>/ inteiro. Devolve quantos arquivos e bytes saíram. */
export async function apagarAudiosDoPedido(bucket, orderId, { dryRun = false } = {}) {
  const vazio = { arquivos: 0, bytes: 0 };
  if (!bucket || !ID_SEGURO.test(String(orderId || ''))) return vazio;
  try {
    const objetos = await listarTudo(bucket, `${PREFIXO}${orderId}/`);
    const bytes = objetos.reduce((a, o) => a + (Number(o.size) || 0), 0);
    if (!dryRun) {
      for (let i = 0; i < objetos.length; i += 1000) {
        await bucket.delete(objetos.slice(i, i + 1000).map((o) => o.key));
      }
    }
    return { arquivos: objetos.length, bytes };
  } catch (e) {
    console.warn('[limpezaR2] Falha ao apagar músicas do pedido:', e?.message);
    return vazio;
  }
}

/**
 * Faxina das músicas órfãs (pasta audios/<id>/ cujo pedido não existe mais no banco).
 *
 * Cada chamada lê UMA página de até 1.000 arquivos (uma listagem), confere no banco de uma vez quais
 * pedidos existem e apaga os órfãos num único delete. A primeira versão listava pasta por pasta
 * (até 200 listagens por chamada) e estourava o limite de requisições da Cloudflare (01/12/2026).
 * Quem chama repete com `proximoCursor` até voltar null. Com dryRun só conta.
 * Pedido apagado só "logicamente" (deleted_at preenchido) NÃO é órfão: fica como está.
 */
export async function varrerOrfaos(bucket, supabase, { cursor, dryRun = true, porPagina = 1000 } = {}) {
  if (!bucket) throw new Error('R2 (nsmusic_media) não configurado');
  if (!supabase) throw new Error('Banco não configurado');

  const pagina = await bucket.list({ prefix: PREFIXO, cursor: cursor || undefined, limit: porPagina });
  const porPasta = new Map();
  for (const o of pagina?.objects || []) {
    const id = String(o.key).slice(PREFIXO.length).split('/')[0];
    if (!ID_SEGURO.test(id)) continue;
    if (!porPasta.has(id)) porPasta.set(id, []);
    porPasta.get(id).push(o);
  }
  const ids = [...porPasta.keys()];

  const existentes = new Set();
  for (let i = 0; i < ids.length; i += 150) {
    const lote = ids.slice(i, i + 150);
    const { data, error } = await supabase.from('orders').select('id').in('id', lote).limit(lote.length);
    if (error) throw new Error(`consulta de pedidos: ${error.message}`);
    for (const row of data || []) existentes.add(row.id);
    // Pasta com o NÚMERO do pedido (NS-…) em vez do id: confere também pela coluna order_number.
    const numeros = lote.filter((id) => id.startsWith('NS-') && !existentes.has(id));
    if (numeros.length) {
      const r = await supabase.from('orders').select('order_number').in('order_number', numeros).limit(numeros.length);
      if (r.error) throw new Error(`consulta de pedidos: ${r.error.message}`);
      for (const row of r.data || []) existentes.add(row.order_number);
    }
  }

  const chavesOrfas = [];
  const resultado = { pastas: ids.length, orfas: 0, arquivos: 0, bytes: 0, proximoCursor: pagina?.truncated ? pagina.cursor : null, dryRun };
  for (const [id, objetos] of porPasta) {
    if (existentes.has(id)) continue;
    resultado.orfas += 1;
    resultado.arquivos += objetos.length;
    resultado.bytes += objetos.reduce((a, o) => a + (Number(o.size) || 0), 0);
    chavesOrfas.push(...objetos.map((o) => o.key));
  }
  if (!dryRun && chavesOrfas.length) {
    for (let i = 0; i < chavesOrfas.length; i += 1000) await bucket.delete(chavesOrfas.slice(i, i + 1000));
  }
  return resultado;
}
