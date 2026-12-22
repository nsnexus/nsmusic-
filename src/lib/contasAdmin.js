// Busca de contas de cliente para o painel. A lista do painel traz só a primeira página (100 contas);
// procurar dentro dela escondia todas as outras (22/12/2026: "a pesquisa do e-mail não presta").
import { variacoesDoTelefone } from './suporteHistorico.js';

const POR_PAGINA = 1000;
const MAX_PAGINAS = 40;
const MAX_RESULTADOS = 30;
const ID_USUARIO = /^[0-9a-f-]{36}$/i;

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const digitos = (t) => String(t || '').replace(/\D/g, '');

/** A conta bate com o que foi digitado (e-mail, nome ou telefone)? */
export function contaCombina(u, termo) {
  const q = semAcento(termo);
  if (!q) return false;
  const m = u?.user_metadata || {};
  if ([u?.email, m.name, m.full_name].some((c) => semAcento(c).includes(q))) return true;
  const d = digitos(termo);
  // Só trata como telefone se não houver letras: "ana2024" não pode bater com qualquer número.
  if (d.length < 4 || /[a-z@]/.test(q)) return false;
  const alvos = [d, ...variacoesDoTelefone(d)];
  return [u?.phone, m.phone, m.whatsapp].some((t) => alvos.some((a) => digitos(t).includes(a)));
}

async function pagina({ url, headers }, params) {
  const res = await fetch(`${url}/auth/v1/admin/users?${new URLSearchParams(params)}`, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`contas_http_${res.status}`);
  const json = await res.json();
  return { users: json?.users || [], total: Number(res.headers?.get?.('x-total-count')) || 0 };
}

async function varrerTodas(conf) {
  const primeira = await pagina(conf, { page: '1', per_page: String(POR_PAGINA) });
  const todas = [...primeira.users];
  // O servidor pode devolver menos por página do que o pedido: a conta usa o que veio de verdade.
  const tamanho = primeira.users.length;
  const paginas = tamanho ? Math.min(MAX_PAGINAS, Math.ceil((primeira.total || tamanho) / tamanho)) : 1;
  for (let p = 2; p <= paginas; p += 4) {
    const lote = Array.from({ length: Math.min(4, paginas - p + 1) }, (_, i) => p + i);
    const r = await Promise.all(lote.map((n) => pagina(conf, { page: String(n), per_page: String(POR_PAGINA) })));
    r.forEach((x) => todas.push(...x.users));
  }
  return todas;
}

async function contaPorId({ url, headers }, id) {
  const res = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers, signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`conta_http_${res.status}`);
  const json = await res.json();
  return json?.user || (json?.id ? json : null);
}

/** Contas de quem já tem outro pedido vinculado com este telefone (a conta pode não ter telefone). */
async function idsPeloTelefone({ url, headers }, termo) {
  const fones = /[a-z@]/i.test(termo) ? [] : variacoesDoTelefone(termo);
  if (!fones.length) return [];
  const qs = new URLSearchParams({ select: 'user_id', customer_phone: `in.(${fones.join(',')})`, user_id: 'not.is.null', deleted_at: 'is.null', limit: '50' });
  const res = await fetch(`${url}/rest/v1/orders?${qs}`, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) return [];
  const linhas = await res.json().catch(() => []);
  return [...new Set((Array.isArray(linhas) ? linhas : []).map((l) => l.user_id))].filter((id) => ID_USUARIO.test(id || ''));
}

/**
 * Contas que batem com QUALQUER um dos termos, mais as dos `ids`.
 * @param {{url: string, headers: object}} conf GoTrue/PostgREST com a chave de serviço
 */
export async function buscarContas(conf, { termos = [], ids = [] } = {}) {
  const achadas = new Map();
  const guardar = (lista) => lista.forEach((u) => { if (u?.id) achadas.set(u.id, u); });
  const limpos = [...new Set(termos.map((t) => String(t || '').trim()).filter((t) => t.length >= 3))].slice(0, 3);

  const pedidos = new Set(ids.filter((id) => ID_USUARIO.test(id || '')));
  const paraVarrer = [];
  for (const termo of limpos) {
    (await idsPeloTelefone(conf, termo)).forEach((id) => pedidos.add(id));
    // E-mail: o próprio servidor de login filtra, rápido. Confere aqui porque versão antiga ignora o filtro.
    if (termo.includes('@')) {
      const { users } = await pagina(conf, { page: '1', per_page: '100', filter: termo.toLowerCase() });
      const certas = users.filter((u) => contaCombina(u, termo));
      if (certas.length) { guardar(certas); continue; }
    }
    paraVarrer.push(termo);
  }
  guardar((await Promise.all([...pedidos].slice(0, 10).map((id) => contaPorId(conf, id)))).filter(Boolean));
  if (paraVarrer.length) {
    guardar((await varrerTodas(conf)).filter((u) => paraVarrer.some((t) => contaCombina(u, t))));
  }
  return [...achadas.values()].slice(0, MAX_RESULTADOS);
}
