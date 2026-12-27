// Chave WIDGET_TOKEN do app do widget (Authorization: Bearer <chave>), só leitura.

function iguais(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** @returns {{ ok: true } | { ok: false, status: number, error: string }} */
export function conferirChaveDoWidget(req, env = {}) {
  const esperado = String(env.WIDGET_TOKEN || process.env.WIDGET_TOKEN || '').trim();
  if (esperado.length < 32) return { ok: false, status: 500, error: 'WIDGET_TOKEN não configurado no servidor.' };
  const recebido = String(req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  return iguais(recebido, esperado) ? { ok: true } : { ok: false, status: 401, error: 'Chave inválida.' };
}
