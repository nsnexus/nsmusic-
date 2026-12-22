// Banco em memória que APLICA os filtros de verdade (a limpeza depende deles para não apagar pago).
const val = (r, c) => (c.startsWith('x_') ? r.extras?.[c.slice(2)] : r[c]);
export function bancoPedidos(tabelas, { recusar = new Set() } = {}) {
  return {
    tabelas,
    from(t) {
      const filtros = []; let ordem = null; let lim = Infinity; let del = false;
      const q = {
        select: () => q,
        delete: () => { del = true; return q; },
        eq: (c, v) => { filtros.push((r) => val(r, c) === v); return q; },
        neq: (c, v) => { filtros.push((r) => val(r, c) !== v); return q; },
        is: (c, v) => { filtros.push((r) => (val(r, c) ?? null) === v); return q; },
        in: (c, vs) => { filtros.push((r) => vs.includes(val(r, c))); return q; },
        lt: (c, v) => { filtros.push((r) => val(r, c) < v); return q; },
        gt: (c, v) => { filtros.push((r) => val(r, c) > v); return q; },
        order: (c) => { ordem = c; return q; },
        limit: (n) => { lim = n; return q; },
        then: (ok, ko) => Promise.resolve().then(() => {
          let l = (tabelas[t] || []).filter((r) => filtros.every((f) => f(r)));
          if (ordem) l = [...l].sort((a, b) => (a[ordem] < b[ordem] ? -1 : 1));
          l = l.slice(0, lim);
          if (del) {
            if (l.some((r) => recusar.has(r.id))) return { data: null, error: { message: 'violates foreign key' } };
            tabelas[t] = tabelas[t].filter((r) => !l.includes(r));
          }
          return { data: l, error: null };
        }).then(ok, ko),
      };
      return q;
    },
  };
}
export const pedido = (id, created_at, mais = {}) => ({
  id, order_number: `NS-${id}`, created_at, payment_status: 'AGUARDANDO_PAGAMENTO', paid_at: null, deleted_at: null,
  production_status: 'AUDIO_GERADO', has_video_access: false, has_playback_access: false, extras: {}, ...mais,
});
export function bucketFake(chaves, uploaded = '2026-10-01T00:00:00Z') {
  const store = new Map(chaves.map((k) => [k, 1000]));
  return {
    store,
    list: async ({ prefix = '', cursor, limit = 1000 } = {}) => {
      const ks = [...store.keys()].filter((k) => k.startsWith(prefix) && (!cursor || k > cursor)).sort();
      const pag = ks.slice(0, limit);
      return { objects: pag.map((key) => ({ key, size: store.get(key), uploaded: new Date(uploaded) })), truncated: ks.length > limit, cursor: pag[pag.length - 1] };
    },
    delete: async (ks) => { for (const k of [].concat(ks)) store.delete(k); },
  };
}
