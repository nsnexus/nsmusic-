// Faxina do R2 (binding env.nsmusic_media, bucket nsmusic-media).
//
// Até 21/12/2026 só olhava audios/ e só contava como lixo a música de pedido que NÃO EXISTE mais no
// banco. Como a limpeza de pedidos estava travada (ver limpezaPedidos.js), os pedidos não pagos
// continuavam no banco, a simulação dava quase nada e o armazenamento passou de 1,2 TB. Agora percorre
// o armazenamento inteiro, diz do que ele é feito e apaga só o que é seguro:
//   - arquivo de pedido que não existe mais (e enviado há mais de 10 dias);
//   - arquivo de pedido NÃO pago criado há mais de 10 dias (junto com o pedido).
// Nunca apaga arquivo de pedido pago, de bônus ou com adicional pago, nem o que não reconhece
// (voz, remix, fotos).

export const DIAS_NAO_PAGO = 10;
export const DIAS_VIDEO_ANTIGO = 30;
const DIA_MS = 24 * 60 * 60 * 1000;
const PREFIXO = 'audios/';
// id do pedido como aparece no caminho: só letras, números, _ e - (nada de / ou ..).
const ID_SEGURO = /^[A-Za-z0-9_-]{6,80}$/;

export const COLUNAS_FAXINA = [
  'id', 'order_number', 'payment_status', 'paid_at', 'created_at', 'deleted_at', 'production_status',
  'has_video_access', 'has_carta_access', 'has_retrospectiva_access', 'has_playback_access', 'has_karaoke_access',
  ...['parentOrderId', 'isSecondGeneration', 'origem', 'paidSku', 'paidAt', 'videoAddonPaid', 'cartaAddonPaid',
    'retrospectivaAddonPaid', 'playbackAddonPaid', 'karaokeAddonPaid', 'hasKaraokeAccess', 'customVoiceAddonPaid',
    'hasCustomVoiceAccess'].map((k) => `x_${k}:extras->${k}`),
].join(',');

/**
 * O cliente pagou alguma coisa deste pedido, ou ele é bônus de um pedido pago? Aceita a linha do banco
 * (com `extras` inteiro ou com os campos x_*). Na dúvida, protege.
 */
export function pedidoProtegido(row) {
  const x = (k) => row?.extras?.[k] ?? row?.[`x_${k}`];
  if (row?.payment_status === 'PAGO' || row?.payment_status === 'PAGAMENTO_APROVADO' || row?.paid_at) return true;
  if (row?.has_video_access || row?.has_carta_access || row?.has_retrospectiva_access || row?.has_playback_access || row?.has_karaoke_access) return true;
  if (['PAGO', 'CONFIG', 'RASCUNHO'].includes(row?.production_status)) return true;
  if (['segunda_geracao', 'segunda_musica'].includes(x('origem')) || x('paidSku')) return true;
  return ['parentOrderId', 'isSecondGeneration', 'paidAt', 'videoAddonPaid', 'cartaAddonPaid', 'retrospectivaAddonPaid',
    'playbackAddonPaid', 'karaokeAddonPaid', 'hasKaraokeAccess', 'customVoiceAddonPaid', 'hasCustomVoiceAccess'].some((k) => Boolean(x(k)));
}

/** De que pedido é este arquivo? null = não reconhecido (voz, remix, fotos…): nunca é apagado. */
export function donoDoArquivo(key) {
  const k = String(key || '');
  let m = k.match(/^(audios|videos|playbacks)\/([^/]+)\/[^/]+$/);
  if (m) return ID_SEGURO.test(m[2]) ? { id: m[2], tipo: m[1] === 'videos' ? 'video' : 'audio' } : null;
  m = k.match(/^videos\/(?:karaoke_)?(.+?)(?:_com_voz)?-\d{12,14}\.mp4$/);
  if (m) return ID_SEGURO.test(m[1]) ? { id: m[1], tipo: 'video' } : null;
  m = k.match(/^playback\/(.+)-\d{12,14}\.mp3$/);
  if (m) return ID_SEGURO.test(m[1]) ? { id: m[1], tipo: 'audio' } : null;
  return null;
}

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
 * Apaga do BANCO os pedidos informados que continuam não pagos e devolve só os ids que saíram mesmo.
 * O filtro de pagamento vai no próprio DELETE: se o cliente pagar no meio da faxina, o pedido fica — e
 * quem chama só apaga os arquivos dos ids devolvidos aqui.
 */
export async function apagarPedidosNaoPagos(supabase, ids) {
  const apagar = async (lote) => {
    const { data, error } = await supabase.from('orders').delete()
      .in('id', lote)
      .neq('payment_status', 'PAGO')
      .neq('payment_status', 'PAGAMENTO_APROVADO')
      .is('paid_at', null)
      .select('id');
    if (error) throw new Error(error.message);
    return (data || []).map((r) => r.id);
  };
  const saiu = [];
  for (let i = 0; i < ids.length; i += 50) {
    const lote = ids.slice(i, i + 50);
    let doLote = [];
    try {
      doLote = await apagar(lote);
    } catch (e) {
      // Um pedido preso por outra tabela (créditos, por exemplo) derruba o lote: vai um por um.
      console.warn('[limpezaR2] Lote de pedidos recusado, tentando um por um:', String(e?.message).slice(0, 200));
      for (let j = 0; j < lote.length; j += 10) {
        const r = await Promise.allSettled(lote.slice(j, j + 10).map((id) => apagar([id])));
        for (const x of r) if (x.status === 'fulfilled') doLote.push(...x.value);
      }
    }
    if (doLote.length) {
      const { error } = await supabase.from('suno_tasks').delete().in('order_id', doLote).select('id');
      if (error) console.warn('[limpezaR2] Não apagou as tarefas de música:', String(error.message).slice(0, 200));
    }
    saiu.push(...doLote);
  }
  return saiu;
}

async function buscarPedidos(supabase, ids) {
  const porId = new Map();
  const consultar = async (coluna, valores) => {
    const { data, error } = await supabase.from('orders').select(COLUNAS_FAXINA).in(coluna, valores).limit(valores.length);
    if (error) throw new Error(`consulta de pedidos: ${error.message}`);
    for (const row of data || []) porId.set(row[coluna], row);
  };
  for (let i = 0; i < ids.length; i += 150) {
    const lote = ids.slice(i, i + 150);
    await consultar('id', lote);
    // Pasta com o NÚMERO do pedido (NS-…) em vez do id: confere também pela coluna order_number.
    const numeros = lote.filter((id) => id.startsWith('NS-') && !porId.has(id));
    if (numeros.length) await consultar('order_number', numeros);
  }
  return porId;
}

export const CATEGORIAS = ['orfao', 'naoPago', 'pagoAudio', 'pagoVideo', 'pagoVideoAntigo', 'naoPagoRecente', 'outros'];
const zerado = () => Object.fromEntries(CATEGORIAS.map((c) => [c, { arquivos: 0, bytes: 0 }]));

/**
 * Lê UMA página (até 1.000 arquivos) do armazenamento inteiro, classifica e, com dryRun: false, apaga
 * `orfao` e `naoPago`. Quem chama repete com `proximoCursor` até voltar null.
 */
export async function varrerArmazenamento(bucket, supabase, { cursor, dryRun = true, porPagina = 1000, agora = Date.now() } = {}) {
  if (!bucket) throw new Error('R2 (nsmusic_media) não configurado');
  if (!supabase) throw new Error('Banco não configurado');

  const pagina = await bucket.list({ cursor: cursor || undefined, limit: porPagina });
  const objetos = (pagina?.objects || []).map((o) => ({ key: o.key, size: Number(o.size) || 0, enviado: new Date(o.uploaded || 0).getTime(), dono: donoDoArquivo(o.key) }));
  const pedidos = await buscarPedidos(supabase, [...new Set(objetos.filter((o) => o.dono).map((o) => o.dono.id))]);

  const corte = agora - DIAS_NAO_PAGO * DIA_MS;
  const corteVideo = agora - DIAS_VIDEO_ANTIGO * DIA_MS;
  const categorias = zerado();
  const orfaos = [];
  const naoPagos = [];
  for (const o of objetos) {
    let cat = 'outros';
    if (o.dono) {
      const p = pedidos.get(o.dono.id);
      if (!p) {
        // Sem data de envio não dá para saber se é recente: fica.
        if (o.enviado > 0 && o.enviado < corte) { cat = 'orfao'; orfaos.push(o.key); }
      } else if (p.deleted_at) {
        cat = 'outros'; // excluído pelo painel: dá para restaurar, então não mexe
      } else if (pedidoProtegido(p)) {
        if (o.dono.tipo === 'audio') cat = 'pagoAudio';
        else cat = o.enviado > 0 && o.enviado < corteVideo ? 'pagoVideoAntigo' : 'pagoVideo';
      } else if (Date.parse(p.created_at) < corte) {
        cat = 'naoPago';
        naoPagos.push({ key: o.key, pedidoId: p.id });
      } else {
        cat = 'naoPagoRecente';
      }
    }
    categorias[cat].arquivos += 1;
    categorias[cat].bytes += o.size;
  }

  let apagados = { arquivos: 0, bytes: 0 };
  if (!dryRun) {
    const ids = [...new Set(naoPagos.map((n) => n.pedidoId))];
    const saiu = new Set(ids.length ? await apagarPedidosNaoPagos(supabase, ids) : []);
    const chaves = [...orfaos, ...naoPagos.filter((n) => saiu.has(n.pedidoId)).map((n) => n.key)];
    for (let i = 0; i < chaves.length; i += 1000) await bucket.delete(chaves.slice(i, i + 1000));
    const set = new Set(chaves);
    apagados = { arquivos: chaves.length, bytes: objetos.reduce((a, o) => a + (set.has(o.key) ? o.size : 0), 0) };
  }
  return { lidos: objetos.length, categorias, apagados, proximoCursor: pagina?.truncated ? pagina.cursor : null, dryRun };
}
