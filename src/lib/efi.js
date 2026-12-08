// Cliente da API Pix da Efí (ex-Gerencianet) — substitui o bypass manual de PIX estático.
//
// A API Pix exige mTLS (certificado cliente) em TODA chamada, inclusive na autenticação — exigência
// do Banco Central para PSPs, não uma opção da Efí. Cloudflare Pages não suporta binding de
// certificado mTLS (só Workers suportam), então esse hop é feito por um Worker dedicado
// (`workers/efi-proxy/`): este módulo chama o Worker por HTTPS simples (`EFI_PROXY_URL` +
// `EFI_PROXY_SECRET`), e é o Worker quem detém o certificado e fala com a Efí — ver
// docs/EFI_SETUP.md para o porquê e o passo a passo.
//
// Como em src/lib/auth.js, as funções aqui recebem `env` explicitamente em vez de chamar
// `getRequestContext()` internamente: quem resolve o contexto (com o try/catch que ele exige fora
// do runtime da Cloudflare) é sempre a rota chamadora — isso mantém este módulo testável em Node puro.
//
// Doc oficial: https://dev.efipay.com.br/docs/api-pix/credenciais

import { PIX_VALIDADE_SEGUNDOS } from './pixValidade.js';
import { fetchWithRetry } from './httpRetry.js';

function readEnvValue(env, name) {
  return String((env && env[name]) || process.env[name] || '').trim();
}

function readSecondAccountValue(env, suffix) {
  return readEnvValue(env, `EFI_CONTA2_${suffix}`) || readEnvValue(env, `EFI_FALLBACK_${suffix}`);
}

/**
 * Monta um ambiente sintético para a segunda conta Efí quando
 * EFI_CONTA2_CLIENT_ID, EFI_CONTA2_CLIENT_SECRET e EFI_CONTA2_PIX_KEY
 * (ou seus equivalentes EFI_FALLBACK_*) estiverem definidos.
 * Retorna null quando a segunda conta não estiver configurada.
 */
export function resolveFallbackEnv(env) {
  const clientId = readSecondAccountValue(env, 'CLIENT_ID');
  const clientSecret = readSecondAccountValue(env, 'CLIENT_SECRET');
  const pixKey = readSecondAccountValue(env, 'PIX_KEY');
  if (!clientId || !clientSecret || !pixKey) return null;

  return {
    ...(env && typeof env === 'object' ? env : {}),
    EFI_CLIENT_ID: clientId,
    EFI_CLIENT_SECRET: clientSecret,
    EFI_PIX_KEY: pixKey,
    EFI_PROXY_URL: readSecondAccountValue(env, 'PROXY_URL') || readEnvValue(env, 'EFI_PROXY_URL'),
    EFI_PROXY_SECRET: readSecondAccountValue(env, 'PROXY_SECRET') || readEnvValue(env, 'EFI_PROXY_SECRET'),
    EFI_ENV: readSecondAccountValue(env, 'ENV') || readEnvValue(env, 'EFI_ENV'),
  };
}

/**
 * Define a ordem de tentativa das contas Efí conforme preferência salva no /admin
 * (`efiPrimaryAccount`: 'primary' | 'fallback'). Se o fallback não estiver configurado,
 * retorna apenas a conta principal sem consultar o banco.
 */
async function resolveAccountOrder(env) {
  const fallbackEnv = resolveFallbackEnv(env);
  if (!fallbackEnv) {
    return [{ account: 'primary', env }];
  }

  let preferred = String(env?.efiPrimaryAccount || '').trim().toLowerCase();
  if (!preferred) {
    try {
      const { lerConfigSite } = await import('./configSite.js');
      const cfg = await lerConfigSite(env);
      preferred = String(cfg?.efiPrimaryAccount || 'primary').trim().toLowerCase();
    } catch {
      preferred = 'primary';
    }
  }

  if (preferred === 'fallback') {
    return [
      { account: 'fallback', env: fallbackEnv },
      { account: 'primary', env },
    ];
  }
  return [
    { account: 'primary', env },
    { account: 'fallback', env: fallbackEnv },
  ];
}

// Qualquer valor que não seja exatamente 'production' cai em homologação — inclusive a variável
// ausente ou com espaço/maiúscula sobrando. Isso é silencioso e produz um 401 idêntico ao de
// credencial errada (credencial de produção recusada pelo host de homologação), então o modo
// resolvido é exposto no diagnóstico de erro das rotas. O nome do ambiente não é segredo.
export function getEfiMode(env) {
  return readEnvValue(env, 'EFI_ENV') === 'production' ? 'production' : 'sandbox';
}

function getBaseUrl(env) {
  return getEfiMode(env) === 'production'
    ? 'https://pix.api.efipay.com.br'
    : 'https://pix-h.api.efipay.com.br';
}

// Fetch que repassa a chamada para o Worker dedicado de mTLS (workers/efi-proxy/) em vez de falar
// direto com a Efí — Cloudflare Pages não tem binding de certificado mTLS, só Workers têm (ver
// comentário de topo do arquivo). Chamar a Efí sem mTLS sempre falha do lado deles (handshake TLS
// recusado) — melhor falhar cedo com uma mensagem clara do que deixar um 401/timeout confuso se
// propagar.
function getRelayFetch(env) {
  const proxyUrl = readEnvValue(env, 'EFI_PROXY_URL');
  const proxySecret = readEnvValue(env, 'EFI_PROXY_SECRET');
  if (!proxyUrl || !proxySecret) {
    throw new Error('EFI_PROXY_URL/EFI_PROXY_SECRET não configurados neste ambiente (ver docs/EFI_SETUP.md).');
  }
  const efiEnv = readEnvValue(env, 'EFI_ENV') || 'sandbox';

  return async (efiUrl, options = {}) => {
    const path = new URL(efiUrl).pathname;
    return fetch(`${proxyUrl}/relay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Efi-Proxy-Secret': proxySecret,
      },
      body: JSON.stringify({
        env: efiEnv,
        path,
        method: options.method || 'GET',
        headers: options.headers || {},
        body: options.body || null,
      }),
      signal: options.signal,
    });
  };
}

async function getAccessToken(env) {
  const clientId = readEnvValue(env, 'EFI_CLIENT_ID');
  const clientSecret = readEnvValue(env, 'EFI_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    throw new Error('EFI_CLIENT_ID/EFI_CLIENT_SECRET não configurados.');
  }

  const relayFetch = getRelayFetch(env);
  const basicAuth = btoa(`${clientId}:${clientSecret}`);

  const res = await fetchWithRetry(
    `${getBaseUrl(env)}/oauth/token`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(10000),
    },
    2,
    relayFetch
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`Falha ao autenticar na Efí (HTTP ${res.status}): ${errText}`);
    // Mesma ideia do efiStatus em createPixCharge: só o código sobe para a rota chamadora poder
    // distinguir "credencial recusada" de "cobrança recusada" sem repassar texto do provedor.
    err.efiStatus = res.status;
    err.efiStage = 'auth';
    // Credencial de produção usada contra o host de homologação (ou vice-versa) devolve exatamente
    // o mesmo 401 de credencial inválida — sem saber o ambiente resolvido, os dois casos são
    // indistinguíveis de fora e a investigação trava (aconteceu em 13/08/2026).
    err.efiEnv = getEfiMode(env) + '-' + (clientId ? clientId.slice(-4) : 'none');
    throw err;
  }

  const data = await res.json();
  if (!data.access_token) {
    throw new Error('Resposta de autenticação da Efí sem access_token.');
  }
  return data.access_token;
}

// txid do Pix: 26 a 35 caracteres alfanuméricos (spec Bacen) — diferente do limite de 25 do campo
// de dados adicionais do BR Code estático que existia antes desta migração.
export function generateTxid(orderId) {
  const base = String(orderId || 'NSMUSIC').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 15);
  const suffix = (Date.now().toString(36) + Math.random().toString(36).slice(2))
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  let txid = (base + suffix).slice(0, 35);
  while (txid.length < 26) txid += '0';
  return txid;
}

/**
 * Cria (ou substitui) uma cobrança Pix imediata com um txid próprio, o que permite correlacionar
 * diretamente com o pedido sem precisar de uma segunda consulta.
 * @param {{orderId: string, amount: number, description?: string}} params
 * @param {object} env - contexto de ambiente resolvido pela rota chamadora (ver módulo acima)
 * @returns {Promise<{txid: string, pixCopiaECola: string, status: string}>}
 */
async function createPixChargeSingle({ orderId, amount, description, txid: reservedTxid }, env) {
  if (!orderId || typeof amount !== 'number' || amount <= 0) {
    throw new Error('createPixCharge requer orderId e amount válidos.');
  }

  const chave = readEnvValue(env, 'EFI_PIX_KEY');
  if (!chave) {
    throw new Error('EFI_PIX_KEY não configurada.');
  }

  const accessToken = await getAccessToken(env);
  const relayFetch = getRelayFetch(env);
  const txid = reservedTxid || generateTxid(orderId);
  if (!/^[A-Za-z0-9]{26,35}$/.test(txid)) throw new Error('Identificação de cobrança inválida.');

  const body = {
    calendario: { expiracao: PIX_VALIDADE_SEGUNDOS },
    valor: { original: amount.toFixed(2) },
    chave,
    solicitacaoPagador: (description || `Pedido NS Music ${orderId}`).slice(0, 140),
  };

  const res = await fetchWithRetry(
    `${getBaseUrl(env)}/v2/cob/${txid}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    },
    2,
    relayFetch
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`Falha ao criar cobrança Pix na Efí (HTTP ${res.status}): ${errText}`);
    // Só o código HTTP sobe para a rota chamadora poder identificar a falha sem repassar ao cliente
    // o texto do provedor (ver .claude/rules/security.md). Sem isso, toda falha aqui chegava ao
    // suporte como "erro ao gerar o PIX", sem nenhuma pista de qual era.
    err.efiStatus = res.status;
    err.efiStage = 'cob';
    err.efiEnv = getEfiMode(env);
    throw err;
  }

  const data = await res.json();
  return {
    txid: data.txid || txid,
    pixCopiaECola: data.pixCopiaECola || '',
    status: data.status || 'ATIVA',
  };
}

export async function createPixCharge(params, env) {
  const attempts = await resolveAccountOrder(env);
  let lastErr = null;
  for (let i = 0; i < attempts.length; i++) {
    const { account, env: attemptEnv } = attempts[i];
    try {
      const charge = await createPixChargeSingle(params, attemptEnv);
      return { ...charge, efiAccount: account };
    } catch (err) {
      lastErr = err;
      if (i < attempts.length - 1) {
        console.warn(`[efi] Falha na conta Efí (${account}) ao criar cobrança; tentando ${attempts[i + 1].account}:`, err.message);
      }
    }
  }
  throw lastErr;
}

/**
 * Consulta o status oficial de uma cobrança na Efí — nunca aprovar um pagamento a partir só do
 * corpo de um webhook; confirmar sempre nesta chamada antes (payments.md).
 * @param {string} txid
 * @param {object} env
 * @returns {Promise<{status: string, valor: {original: string}} | null>}
 */
async function getChargeStatusSingle(txid, env) {
  const accessToken = await getAccessToken(env);
  const relayFetch = getRelayFetch(env);

  const res = await fetchWithRetry(
    `${getBaseUrl(env)}/v2/cob/${txid}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    },
    2,
    relayFetch
  );

  if (!res.ok) {
    if (res.status === 404) return null;
    const errText = await res.text().catch(() => '');
    if (res.status === 400 && (errText.includes('cobranca_nao_encontrada') || errText.includes('não encontrada'))) return null;
    const err = new Error(`Falha ao consultar cobrança Pix na Efí (HTTP ${res.status}): ${errText}`);
    err.efiStatus = res.status;
    err.efiStage = 'cob_query';
    throw err;
  }

  return res.json();
}

export async function getChargeStatus(txid, env) {
  if (!txid) return null;

  const attempts = await resolveAccountOrder(env);
  let firstErr = null;
  for (let i = 0; i < attempts.length; i++) {
    const { account, env: attemptEnv } = attempts[i];
    try {
      const result = await getChargeStatusSingle(txid, attemptEnv);
      if (result) return result;
    } catch (err) {
      if (!firstErr) firstErr = err;
      if (i < attempts.length - 1) {
        console.warn(`[efi] Falha ao consultar cobrança na conta (${account}); tentando ${attempts[i + 1].account}:`, err.message);
      }
    }
  }

  if (firstErr) throw firstErr;
  return null;
}

/** ID do Pix (fim a fim) no formato do Bacen: E + ISPB (8) + data/hora (12) + 11 caracteres. */
export function normalizarE2e(texto) {
  const limpo = String(texto || '').replace(/\s+/g, '');
  return /^[Ee]\d{20}[A-Za-z0-9]{11}$/.test(limpo) ? `E${limpo.slice(1)}` : '';
}

/**
 * Pix recebido, pelo ID fim a fim (o que aparece no comprovante do cliente e nos pedidos de
 * devolução/MED da Efí). Somente leitura. Devolve null quando a Efí não conhece esse Pix.
 * @returns {Promise<{e2e:string, txid:string, valor:number, horario:string, pagadorNome:string, devolvido:number} | null>}
 */
async function consultarPixPorE2eSingle(id, env) {
  const accessToken = await getAccessToken(env);
  const res = await fetchWithRetry(
    `${getBaseUrl(env)}/v2/pix/${id}`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000) },
    2,
    getRelayFetch(env)
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    const texto = await res.text().catch(() => '');
    if (res.status === 400 && /nao_encontrad|não encontrad/i.test(texto)) return null;
    const err = new Error(`Falha ao consultar Pix na Efí (HTTP ${res.status})`);
    err.efiStatus = res.status;
    throw err;
  }
  const d = await res.json();
  const devolvido = (Array.isArray(d.devolucoes) ? d.devolucoes : [])
    .filter((x) => x?.status !== 'NAO_REALIZADO')
    .reduce((t, x) => t + (Number(x?.valor) || 0), 0);
  return {
    e2e: d.endToEndId || id,
    txid: d.txid || '',
    valor: Number(d.valor) || 0,
    horario: d.horario || '',
    pagadorNome: d.pagador?.nome || '',
    devolvido: Math.round(devolvido * 100) / 100,
  };
}

export async function consultarPixPorE2e(e2e, env) {
  const id = normalizarE2e(e2e);
  if (!id) return null;

  const attempts = await resolveAccountOrder(env);
  let firstErr = null;
  for (let i = 0; i < attempts.length; i++) {
    const { account, env: attemptEnv } = attempts[i];
    try {
      const result = await consultarPixPorE2eSingle(id, attemptEnv);
      if (result) return result;
    } catch (err) {
      if (!firstErr) firstErr = err;
      if (i < attempts.length - 1) {
        console.warn(`[efi] Falha ao consultar Pix E2E na conta (${account}); tentando ${attempts[i + 1].account}:`, err.message);
      }
    }
  }

  if (firstErr) throw firstErr;
  return null;
}

/** O pedido que aparece no "solicitacaoPagador" da cobrança ("Pedido NS Music <id>"). */
export function pedidoDaDescricaoDaCobranca(texto) {
  const m = String(texto || '').match(/Pedido NS Music\s+([A-Za-z0-9_-]{4,80})/);
  return m ? m[1] : '';
}

/**
 * Consulta (somente leitura) o webhook registrado na chave Pix.
 *
 * Existe para responder sem adivinhação a pergunta que apareceu em 21/09/2026, quando pagamentos
 * de clientes deixaram de ser identificados: a Efí está mesmo configurada para nos avisar? Sem
 * isto, a única forma de saber era abrir o painel da Efí à mão, e o segredo do relay não é
 * legível depois de configurado.
 *
 * Devolve `null` quando não há webhook registrado (HTTP 404 da Efí) — que é justamente o achado
 * que explicaria tudo.
 */
export async function getRegisteredWebhook(env) {
  const chave = readEnvValue(env, 'EFI_PIX_KEY');
  if (!chave) throw new Error('EFI_PIX_KEY não configurada.');

  const accessToken = await getAccessToken(env);
  const relayFetch = getRelayFetch(env);

  const res = await fetchWithRetry(
    `${getBaseUrl(env)}/v2/webhook/${chave}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    },
    2,
    relayFetch
  );

  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Falha ao consultar webhook na Efí (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }

  return res.json();
}

// Código e mensagem de erro que a Efí devolve no corpo (ex.: {"nome":"chave_invalida","mensagem":…}).
// Não contém segredo; serve para o diagnóstico do admin dizer o motivo da recusa.
function motivoDaEfi(texto) {
  const bruto = String(texto || '');
  try {
    const inicio = bruto.indexOf('{');
    if (inicio < 0) return bruto.replace(/\s+/g, ' ').slice(0, 200);
    const j = JSON.parse(bruto.slice(inicio));
    return [j.nome || j.error || j.title, j.mensagem || j.error_description || j.detail]
      .filter(Boolean).join(': ').slice(0, 200);
  } catch {
    return bruto.replace(/\s+/g, ' ').slice(0, 120);
  }
}

async function respostaCruaDoToken(env) {
  try {
    const clientId = readEnvValue(env, 'EFI_CLIENT_ID');
    const clientSecret = readEnvValue(env, 'EFI_CLIENT_SECRET');
    const res = await getRelayFetch(env)(`${getBaseUrl(env)}/oauth/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(10000),
    });
    const corpo = await res.text().catch(() => '');
    const doWorker = /falha ao (chamar|processar)|não configurado|secret inválido|não permitido/i.test(corpo);
    return {
      efiStatus: res.status,
      message: doWorker
        ? `Ponte de certificado (Worker efi-proxy): ${motivoDaEfi(corpo)} — a Efí recusou a conexão com o certificado ou não respondeu`
        : `Efí respondeu ${res.status}: ${motivoDaEfi(corpo) || 'sem corpo'}`,
    };
  } catch (err) {
    return { message: `Sem resposta da ponte: ${err?.name || 'erro'}` };
  }
}

/**
 * O aviso automático (webhook) desta conta: está cadastrado, aponta para o nosso domínio e com o
 * segredo que o site espera? Só devolve booleanos e o host: o segredo nunca sai daqui.
 */
async function conferirWebhookDaConta(env, segredoEsperado) {
  try {
    const webhook = await getRegisteredWebhook(env);
    if (!webhook) return { registrado: false };
    let host = '';
    let segredo = '';
    try {
      const u = new URL(String(webhook.webhookUrl || webhook.webhook_url || ''));
      host = u.host;
      segredo = String(u.searchParams.get('secret') || '').split('/')[0].trim();
    } catch { /* URL inesperada: host vazio aparece no painel */ }
    const { DOMINIO_CANONICO } = await import('./siteUrl.js');
    return {
      registrado: true,
      host,
      apontaParaODominioAtual: host === new URL(DOMINIO_CANONICO).host,
      segredoConfere: Boolean(segredo && segredoEsperado && segredo === segredoEsperado),
    };
  } catch (err) {
    return { erro: err?.name === 'TimeoutError' ? 'A Efí não respondeu a tempo' : 'Não foi possível consultar' };
  }
}

/** Testa UMA conta, sem cair na outra (createPixChargeSingle): o resultado é dela mesma. */
async function diagnosticarConta(env, segredoWebhook) {
  const chave = readEnvValue(env, 'EFI_PIX_KEY');
  const etapas = [];
  const resultado = {
    ambiente: getEfiMode(env),
    chave: chave ? `…${chave.replace(/\D/g, '').slice(-4) || chave.slice(-4)}` : 'não configurada',
    etapas,
  };
  const medir = async (nome, fn) => {
    const inicio = Date.now();
    try {
      const r = await fn();
      etapas.push({ etapa: nome, ok: true, ms: Date.now() - inicio });
      return r;
    } catch (err) {
      etapas.push({
        etapa: nome,
        ok: false,
        ms: Date.now() - inicio,
        http: err?.efiStatus || null,
        motivo: err?.name === 'TimeoutError' || /timed? ?out|abort/i.test(String(err?.message))
          ? 'A Efí não respondeu a tempo'
          : (/^(Ponte|Efí respondeu|Sem resposta)/.test(String(err?.message)) ? String(err.message).slice(0, 240) : motivoDaEfi(err?.message)) || 'erro sem detalhe',
      });
      throw err;
    }
  };
  try {
    await medir('autenticação', async () => {
      try {
        return await getAccessToken(env);
      } catch (err) {
        // 5xx some no retry ("HTTP 502" sem corpo). Uma chamada direta mostra quem falhou:
        // a ponte de certificado (Worker) ou a própria Efí.
        if (!err?.efiStatus) Object.assign(err, await respostaCruaDoToken(env));
        throw err;
      }
    });
    const teste = await medir('criar cobrança de teste', () => createPixChargeSingle({
      orderId: 'diagnostico', amount: 1, description: 'Teste de diagnóstico NS Music (não pagar)',
    }, env));
    resultado.ok = Boolean(teste?.pixCopiaECola);
  } catch {
    resultado.ok = false;
  }
  if (etapas[0]?.ok) resultado.webhook = await conferirWebhookDaConta(env, segredoWebhook);
  return resultado;
}

/**
 * Diagnóstico do admin ("Testar Efí"): em cada conta configurada, autentica, cria uma cobrança de
 * teste de R$ 1,00 (ninguém paga; vence sozinha) e confere o aviso automático (webhook). Diz em qual
 * etapa a Efí recusou e por quê. Nunca devolve credencial.
 *
 * Os campos de topo (ok, ambiente, chave, etapas) são os da conta ATIVA, a que gera os Pix novos;
 * `contas` traz as duas. Antes só a conta 1 era testada — e, com a contingência entre contas, o
 * teste podia passar pela conta 2 sem dizer (08/12/2026).
 */
export async function diagnosticarEfi(env) {
  const ordem = await resolveAccountOrder(env);
  const ativa = ordem[0].account;
  const segredos = {
    primary: readEnvValue(env, 'EFI_WEBHOOK_SECRET'),
    fallback: readSecondAccountValue(env, 'WEBHOOK_SECRET'),
  };
  const rotulos = { primary: 'Conta 1', fallback: 'Conta 2' };
  const contas = await Promise.all(
    ['primary', 'fallback']
      .map((conta) => ordem.find((o) => o.account === conta))
      .filter(Boolean)
      .map(async ({ account, env: envConta }) => ({
        conta: account,
        rotulo: rotulos[account],
        ativa: account === ativa,
        ...(await diagnosticarConta(envConta, segredos[account])),
      }))
  );
  const daAtiva = contas.find((c) => c.ativa) || contas[0];
  return { ok: daAtiva.ok, ambiente: daAtiva.ambiente, chave: daAtiva.chave, etapas: daAtiva.etapas, contaAtiva: ativa, contas };
}
