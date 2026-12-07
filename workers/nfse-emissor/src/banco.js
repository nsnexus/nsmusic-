// Acesso mínimo ao Supabase (PostgREST) com a chave service_role, sem dependências.
export class Banco {
  constructor(url, chave, { fetchImpl = fetch } = {}) {
    if (!url || !chave) throw new Error('SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórias.');
    this.base = `${url.replace(/\/$/, '')}/rest/v1`;
    this.headers = { apikey: chave, Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' };
    this.fetch = fetchImpl;
  }

  async req(metodo, caminho, corpo, extra = {}) {
    const res = await this.fetch(`${this.base}${caminho}`, {
      method: metodo,
      headers: { ...this.headers, ...extra },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(20000),
    });
    const texto = await res.text();
    if (!res.ok) throw new Error(`Supabase ${metodo} ${caminho.split('?')[0]} → HTTP ${res.status}: ${texto.slice(0, 200)}`);
    return texto ? JSON.parse(texto) : null;
  }

  rpc(funcao, args = {}) { return this.req('POST', `/rpc/${funcao}`, args); }

  async config() {
    const linhas = await this.req('GET', '/nfse_config?id=eq.1&select=*');
    return linhas?.[0] || null;
  }

  atualizarConfig(campos) {
    return this.req('PATCH', '/nfse_config?id=eq.1', { ...campos, updated_at: new Date().toISOString() }, { Prefer: 'return=minimal' });
  }

  atualizarNota(id, campos) {
    if (!Number.isInteger(Number(id))) throw new Error('id de nota inválido');
    return this.req('PATCH', `/notas_fiscais?id=eq.${Number(id)}`, { ...campos, updated_at: new Date().toISOString() }, { Prefer: 'return=minimal' });
  }
}
