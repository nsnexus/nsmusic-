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
 * Anda pelas pastas em páginas (`cursor`) para caber no tempo de uma requisição; quem chama repete
 * com o `proximoCursor` até ele voltar null. Com dryRun só conta.
 * Pedido apagado só "logicamente" (deleted_at preenchido) NÃO é órfão: fica como está.
 */
export async function varrerOrfaos(bucket, supabase, { cursor, dryRun = true, porPagina = 200 } = {}) {
  if (!bucket) throw new Error('R2 (nsmusic_media) não configurado');
  if (!supabase) throw new Error('Banco não configurado');

  const pagina = await bucket.list({ prefix: PREFIXO, delimiter: '/', cursor: cursor || undefined, limit: porPagina });
  const ids = (pagina?.delimitedPrefixes || [])
    .map((p) => p.slice(PREFIXO.length).replace(/\/$/, ''))
    .filter((id) => ID_SEGURO.test(id));

  const existentes = new Set();
  if (ids.length) {
    const { data, error } = await supabase.from('orders').select('id').in('id', ids).limit(ids.length);
    if (error) throw new Error(`consulta de pedidos: ${error.message}`);
    for (const row of data || []) existentes.add(row.id);
    // Pasta com o NÚMERO do pedido (NS-…) em vez do id: confere também pela coluna order_number.
    const numeros = ids.filter((id) => id.startsWith('NS-') && !existentes.has(id));
    if (numeros.length) {
      const r = await supabase.from('orders').select('order_number').in('order_number', numeros).limit(numeros.length);
      if (r.error) throw new Error(`consulta de pedidos: ${r.error.message}`);
      for (const row of r.data || []) existentes.add(row.order_number);
    }
  }

  const resultado = { pastas: ids.length, orfas: 0, arquivos: 0, bytes: 0, proximoCursor: pagina?.truncated ? pagina.cursor : null, dryRun };
  for (const id of ids) {
    if (existentes.has(id)) continue;
    const r = await apagarAudiosDoPedido(bucket, id, { dryRun });
    resultado.orfas += 1;
    resultado.arquivos += r.arquivos;
    resultado.bytes += r.bytes;
  }
  return resultado;
}
