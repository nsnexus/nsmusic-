// Variáveis de ambiente do emissor (ver .env.example).
import { AMBIENTES } from './sefin.js';

export function lerAmbiente(env = process.env) {
  const ambiente = String(env.NFSE_AMBIENTE || 'homologacao').trim().toLowerCase();
  if (!AMBIENTES[ambiente]) throw new Error('NFSE_AMBIENTE deve ser "homologacao" ou "producao".');
  return {
    ambiente,
    supabaseUrl: env.SUPABASE_URL,
    supabaseChave: env.SUPABASE_SERVICE_ROLE_KEY,
    certCaminho: env.NFSE_CERT_CAMINHO || '/run/secrets/certificado.pfx',
    certSenha: env.NFSE_CERT_SENHA || '',
    intervaloSeg: Math.max(30, Number(env.NFSE_INTERVALO_SEGUNDOS || 30)),
    lote: Math.min(20, Math.max(1, Number(env.NFSE_LOTE || 5))),
  };
}
