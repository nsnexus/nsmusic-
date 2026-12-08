// Traduz o sunoError gravado no pedido ("kie_429 | salpx_402: Salpx recusou: ...") para o dono
// entender sem abrir o código: quem recusou e o provável porquê. Só o painel usa (08/12/2026).

const NOMES = { kie: 'Kie', salpx: 'Salpx', unifically: 'Unifically', suno_local: 'Robô local' };

function porCodigo(codigo) {
  const c = String(codigo || '');
  if (c === '429' || c === '402' || c === '430') return c === '430' ? 'limite de chamadas atingido' : 'sem crédito / saldo';
  if (c === '401' || c === '403') return 'chave de acesso recusada';
  if (c === '413' || c === '400' || c === '422') return 'pedido recusado (letra ou estilo grande demais / inválido)';
  if (c === '455' || c === '503') return 'em manutenção';
  if (c === '504' || c === 'network') return 'não respondeu a tempo';
  if (c === 'no_taskid') return 'aceitou mas não devolveu a tarefa';
  if (/^5\d\d$/.test(c)) return 'fora do ar (erro do lado deles)';
  return c ? `código ${c}` : 'motivo não informado';
}

function trecho(t) {
  const s = String(t || '').trim();
  const m = s.match(/^([a-z_]+?)_([a-z0-9_]+)(?::\s*(.*))?$/i);
  if (!m) return s;
  const [, prov, codigo, detalhe] = m;
  const nome = NOMES[prov];
  if (!nome) return s;
  return `${nome}: ${porCodigo(codigo.replace(/\s.*$/, ''))}${detalhe ? ` (${detalhe})` : ''}`;
}

/** "kie_429 | salpx_402: ..." → "Kie: sem crédito / saldo · Salpx: sem crédito / saldo (Salpx recusou: ...)" */
export function explicarFalhaGeracao(sunoError) {
  const s = String(sunoError || '').trim();
  if (!s) return '';
  if (/_failover_to_/.test(s)) {
    // Formato antigo (antes de 08/12/2026): só dizia que o principal caiu e a reserva também.
    const [prov] = s.split('_failover_to_');
    return `${NOMES[prov] || prov} e a reserva falharam (motivo real não foi guardado nesta versão do sistema)`;
  }
  return s.split(/\s*\|\s*|\s*→\s*/).filter(Boolean).map((p) => (/^tentando /.test(p) ? `tentando ${NOMES[p.slice(9)] || p.slice(9)}…` : trecho(p))).join(' · ');
}
