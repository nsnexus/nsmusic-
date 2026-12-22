// Configuração editável pelo painel, sem deploy.
// Mora em `config` (chave: 'site') no Supabase. Escrita só pela rota /api/admin/config, com requireAdmin.

export const WHATSAPP_SUPORTE_PADRAO = '5594991081351';

// Link para mensagens prontas (Direct, avisos): divide os atendimentos entre os chips conectados e só
// cai no número ADM quando não há nenhum. Nunca escrever wa.me/<número ADM> direto numa mensagem.
export const LINK_ATENDIMENTO = 'nsmusic.ia.br/whatsapp?direto=1';

export const CONFIG_DOC = { colecao: 'config', id: 'site' };

const CACHE_SITE_MS = 30 * 1000;
let cacheSite = null; // { valor, em }

export function invalidarCacheConfigSite() {
  cacheSite = null;
}

// Aceita o que o admin digitar ("(94) 99106-4043", "+55 94 9910-6043") e devolve só dígitos com o
// 55 na frente, que é o formato que o wa.me exige.
export function normalizarNumeroWhatsapp(valor) {
  const digitos = String(valor || '').replace(/\D/g, '');
  if (!digitos) return '';
  if (digitos.startsWith('55') && (digitos.length === 12 || digitos.length === 13)) return digitos;
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  return '';
}

export async function lerConfigSite(env = {}) {
  try {
    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/admin/config');
        if (res.ok) {
          const json = await res.json();
          if (json?.whatsappSuporte) {
            return {
              whatsappSuporte: json.whatsappSuporte,
              agentEnabled: json.agentEnabled !== false,
              sunoPrimaryProvider: json.sunoPrimaryProvider || null,
              efiPrimaryAccount: json.efiPrimaryAccount === 'fallback' ? 'fallback' : 'primary',
              // Sem esta linha o painel nunca soube que a Conta 2 estava na Cloudflare: mostrava
              // "ainda não configurada" e deixava o botão travado (08/12/2026).
              efiFallbackConfigured: json.efiFallbackConfigured === true,
              contingencyMode: json.contingencyMode === true,
              sunoWorkerHeartbeat: json.sunoWorkerHeartbeat || null,
              abandonedPixRecoveryEnabled: json.abandonedPixRecoveryEnabled === true,
              abandonedPixRecoveryMaxPerHour: Number(json.abandonedPixRecoveryMaxPerHour) || 15
            };
          }
        }
      } catch {}
    }

    if (typeof window === 'undefined' && cacheSite && Date.now() - cacheSite.em < CACHE_SITE_MS) {
      return cacheSite.valor;
    }

    const { getSupabaseEdge } = await import('./supabase-edge.js');
    const supabase = getSupabaseEdge(env);
    if (supabase) {
      const { data, error } = await supabase
        .from('config')
        .select('valor')
        .eq('chave', 'site')
        .maybeSingle();

      // Leitura falhou: vale a última configuração boa (mesmo vencida) e o padrão NUNCA vai para o
      // cache. Senão um soluço do banco trocava a conta Efí escolhida pela Conta 1 por 30 s.
      if (error) {
        if (typeof window === 'undefined' && cacheSite) return cacheSite.valor;
        throw new Error(error.message);
      }

      if (data?.valor) {
        const valor = {
          whatsappSuporte: data.valor.whatsappSuporte || WHATSAPP_SUPORTE_PADRAO,
          agentEnabled: data.valor.agentEnabled !== false,
          sunoPrimaryProvider: data.valor.sunoPrimaryProvider || null,
          efiPrimaryAccount: data.valor.efiPrimaryAccount === 'fallback' ? 'fallback' : 'primary',
          contingencyMode: data.valor.contingencyMode === true,
          abandonedPixRecoveryEnabled: data.valor.abandonedPixRecoveryEnabled === true,
          abandonedPixRecoveryMaxPerHour: Number(data.valor.abandonedPixRecoveryMaxPerHour) || 15,
          ...data.valor
        };
        if (typeof window === 'undefined') cacheSite = { valor, em: Date.now() };
        return valor;
      }
    }

    const padrao = {
      whatsappSuporte: WHATSAPP_SUPORTE_PADRAO,
      agentEnabled: true,
      sunoPrimaryProvider: null,
      efiPrimaryAccount: 'primary',
      contingencyMode: false,
      abandonedPixRecoveryEnabled: false,
      abandonedPixRecoveryMaxPerHour: 15
    };
    return padrao;
  } catch (e) {
    console.warn('[config] não foi possível ler config/site:', e.message);
    return {
      whatsappSuporte: WHATSAPP_SUPORTE_PADRAO,
      agentEnabled: true,
      sunoPrimaryProvider: null,
      efiPrimaryAccount: 'primary',
      contingencyMode: false,
      abandonedPixRecoveryEnabled: false,
      abandonedPixRecoveryMaxPerHour: 15
    };
  }
}
