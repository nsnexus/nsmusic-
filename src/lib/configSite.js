// Configuração editável pelo painel, sem deploy.
// Mora em `config` (chave: 'site') no Supabase. Escrita só pela rota /api/admin/config, com requireAdmin.

export const WHATSAPP_SUPORTE_PADRAO = '5594991081351';

// Link para mensagens prontas (Direct, avisos): divide os atendimentos entre os chips conectados e só
// cai no número ADM quando não há nenhum. Nunca escrever wa.me/<número ADM> direto numa mensagem.
export const LINK_ATENDIMENTO = 'nsmusic.ia.br/whatsapp?direto=1';

export const CONFIG_DOC = { colecao: 'config', id: 'site' };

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

    const { getSupabaseEdge } = await import('./supabase-edge.js');
    const supabase = getSupabaseEdge(env);
    if (supabase) {
      const { data } = await supabase
        .from('config')
        .select('valor')
        .eq('chave', 'site')
        .maybeSingle();

      if (data?.valor) {
        return {
          whatsappSuporte: data.valor.whatsappSuporte || WHATSAPP_SUPORTE_PADRAO,
          agentEnabled: data.valor.agentEnabled !== false,
          sunoPrimaryProvider: data.valor.sunoPrimaryProvider || null,
          efiPrimaryAccount: data.valor.efiPrimaryAccount === 'fallback' ? 'fallback' : 'primary',
          contingencyMode: data.valor.contingencyMode === true,
          abandonedPixRecoveryEnabled: data.valor.abandonedPixRecoveryEnabled === true,
          abandonedPixRecoveryMaxPerHour: Number(data.valor.abandonedPixRecoveryMaxPerHour) || 15,
          ...data.valor
        };
      }
    }

    return {
      whatsappSuporte: WHATSAPP_SUPORTE_PADRAO,
      agentEnabled: true,
      sunoPrimaryProvider: null,
      efiPrimaryAccount: 'primary',
      contingencyMode: false,
      abandonedPixRecoveryEnabled: false,
      abandonedPixRecoveryMaxPerHour: 15
    };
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
