// Processo principal: um ciclo a cada NFSE_INTERVALO_SEGUNDOS (padrão 60 s).
import { lerAmbiente } from './ambiente.js';
import { carregarCertificadoA1, diasParaVencer } from './certificado.js';
import { ClienteSefin } from './sefin.js';
import { Banco } from './banco.js';
import { executarCiclo } from './emissor.js';

const cfg = lerAmbiente();
const certificado = carregarCertificadoA1(cfg.certCaminho, cfg.certSenha);
const banco = new Banco(cfg.supabaseUrl, cfg.supabaseChave);
const sefin = new ClienteSefin(certificado, cfg.ambiente);

console.log(`[nfse] Emissor iniciado. Ambiente: ${cfg.ambiente.toUpperCase()}. Certificado: ${certificado.titular} (${certificado.cnpj || 'CNPJ não lido'}), vence em ${diasParaVencer(certificado)} dias.`);

let rodando = false;
let parar = false;

async function ciclo() {
  if (rodando || parar) return;
  rodando = true;
  try {
    const dias = diasParaVencer(certificado);
    if (dias < 0) {
      await banco.atualizarConfig({ emissor_visto_em: new Date().toISOString(), emissor_ambiente: cfg.ambiente, emissor_mensagem: 'Certificado digital VENCIDO. Renove e troque o arquivo na VPS.' });
      console.error('[nfse] Certificado vencido: emissão parada.');
      return;
    }
    const r = await executarCiclo({ banco, sefin, certificado, ambiente: cfg.ambiente, lote: cfg.lote });
    if (dias <= 30) {
      await banco.atualizarConfig({ emissor_mensagem: `ATENÇÃO: o certificado vence em ${dias} dias. ${r.motivo ? '' : 'Emissão funcionando.'}`.trim() });
    }
    if (r.EMITIDA || r.ERRO || r.PENDENTE) console.log('[nfse] Ciclo:', JSON.stringify(r));
  } catch (e) {
    console.error('[nfse] Falha no ciclo:', e.message);
  } finally {
    rodando = false;
  }
}

const timer = setInterval(ciclo, cfg.intervaloSeg * 1000);
ciclo();

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, () => {
    parar = true;
    clearInterval(timer);
    console.log('[nfse] Encerrando…');
    const espera = setInterval(() => { if (!rodando) { clearInterval(espera); process.exit(0); } }, 200);
  });
}
