// Verificação de identidade de administrador no servidor (Supabase Auth).
//
// O projeto é Edge-only. O token de sessão JWT do Supabase é validado via endpoint /auth/v1/user
// da API do Supabase, que confirma assinatura e expiração e devolve os dados da conta.
//
// A identidade de admin usa:
//   1. Role 'admin' nos metadados do usuário (app_metadata ou user_metadata).
//   2. Allowlist de e-mail `ADMIN_EMAILS`. Qualquer um dos dois concede acesso.

import { resolveSupabaseConfig } from './supabase-edge.js';

// Conta já conferida, por até 60 s neste isolate. O dashboard faz várias chamadas juntas e cada uma
// perguntava de novo ao servidor de login, que fica na mesma VPS do banco.
const VALIDADE_CONFERIDO_MS = 60 * 1000;
const conferidos = new Map();

/** @returns {Promise<{account: object|null, indisponivel: boolean}>} */
async function conferirToken(token, env = {}) {
  const { url, anonKey } = resolveSupabaseConfig(env);
  if (!token || !url || !anonKey) return { account: null, indisponivel: false };

  const guardado = conferidos.get(token);
  if (guardado && guardado.ate > Date.now()) return { account: guardado.account, indisponivel: false };

  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
      method: 'GET',
      headers: {
        'apikey': anonKey,
        'Authorization': `Bearer ${token}`
      },
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) return { account: null, indisponivel: res.status >= 500 || res.status === 429 };
    const user = await res.json().catch(() => null);
    if (!user || !user.id) return { account: null, indisponivel: false };

    const account = {
      uid: user.id,
      email: user.email || null,
      emailVerified: Boolean(user.email_confirmed_at),
      isAdminClaim: user.app_metadata?.role === 'admin',
    };
    if (conferidos.size > 200) conferidos.clear();
    conferidos.set(token, { account, ate: Date.now() + VALIDADE_CONFERIDO_MS });
    return { account, indisponivel: false };
  } catch (err) {
    console.warn('[auth] Falha ao verificar token Supabase:', err.message);
    return { account: null, indisponivel: true };
  }
}

export async function verifySupabaseToken(token, env = {}) {
  return (await conferirToken(token, env)).account;
}

/** Só para testes. */
export function esquecerTokensConferidos() {
  conferidos.clear();
}

function getAdminEmails(env = {}) {
  const raw = env.ADMIN_EMAILS || process.env.ADMIN_EMAILS || '';
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function extractBearerToken(req) {
  const header = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/** Cliente autenticado comum. Use para qualquer saldo, crédito ou dado de conta. */
export async function requireCustomer(req, env = {}) {
  const account = await getCustomer(req, env);
  if (!account) return { ok: false, status: 401, error: 'Faça login para acessar sua conta.' };
  return { ok: true, uid: account.uid, email: account.email, emailVerified: account.emailVerified };
}

export async function getCustomer(req, env = {}) {
  const token = extractBearerToken(req);
  if (!token) return null;

  const account = await verifySupabaseToken(token, env);
  return account || null;
}

/**
 * Exige que a requisição traga um token de Supabase válido, pertencente a uma conta com
 * o role `admin` OU cujo e-mail está na allowlist `ADMIN_EMAILS`.
 * Retorna { ok: true, uid, email } ou { ok: false, status, error }.
 */
export async function requireAdmin(req, env = {}) {
  const idToken = extractBearerToken(req);
  if (!idToken) {
    return { ok: false, status: 401, error: 'Token de autenticação ausente.' };
  }

  const { account, indisponivel } = await conferirToken(idToken, env);

  // Login fora do ar não é sessão vencida: 503 faz o painel tentar de novo em vez de deslogar.
  if (indisponivel) return { ok: false, status: 503, error: 'O servidor está lento agora. Tente de novo em instantes.' };

  if (!account) {
    return { ok: false, status: 401, error: 'Token de autenticação inválido ou expirado.' };
  }

  if (account.isAdminClaim) {
    return { ok: true, uid: account.uid, email: account.email };
  }

  const adminEmails = getAdminEmails(env);
  if (adminEmails.length === 0) {
    console.warn('[auth] ADMIN_EMAILS não configurado e nenhum custom claim — nenhuma conta pode ser autorizada.');
  }

  if (!account.email || !account.emailVerified || !adminEmails.includes(account.email.toLowerCase())) {
    return { ok: false, status: 403, error: 'Conta autenticada não tem permissão de administrador.' };
  }

  return { ok: true, uid: account.uid, email: account.email };
}
