// Ferramentas de linha de comando (rodar dentro do container na VPS):
//
//   node src/cli.js diagnostico
//       Lê o certificado e a configuração do banco e diz o que falta. Não envia nada.
//
//   node src/cli.js teste-homologacao --cpf 12345678909 --nome "Seu Nome" [--valor 1.00] --confirmo
//       Emite UMA nota de teste na PRODUÇÃO RESTRITA (sem valor fiscal), com a configuração do painel.
//       Só roda com NFSE_AMBIENTE=homologacao e com --confirmo. Não mexe na fila de vendas.
import { lerAmbiente } from './ambiente.js';
import { carregarCertificadoA1, diasParaVencer } from './certificado.js';
import { ClienteSefin } from './sefin.js';
import { Banco } from './banco.js';
import { pendenciasConfig, prepararDps } from './emissor.js';
import { assinarXml } from './assinatura.js';
import { cpfValido, extrairNumeroNfse } from './dps.js';

const args = process.argv.slice(2);
const comando = args[0];
const opcao = (nome) => { const i = args.indexOf(`--${nome}`); return i >= 0 ? args[i + 1] : undefined; };

async function main() {
  const cfg = lerAmbiente();
  const certificado = carregarCertificadoA1(cfg.certCaminho, cfg.certSenha);
  const banco = new Banco(cfg.supabaseUrl, cfg.supabaseChave);
  const config = await banco.config();

  console.log(`Ambiente ............ ${cfg.ambiente === 'producao' ? 'PRODUÇÃO (notas com valor fiscal)' : 'HOMOLOGAÇÃO (produção restrita, sem valor fiscal)'}`);
  console.log(`Certificado ......... ${certificado.titular}`);
  console.log(`CNPJ do certificado . ${certificado.cnpj || 'não consegui ler do certificado'}`);
  console.log(`Vence em ............ ${diasParaVencer(certificado)} dias (${certificado.validoAte.toISOString().slice(0, 10)})`);
  console.log(`CNPJ no painel ...... ${config?.cnpj || '(vazio)'}`);
  const faltas = pendenciasConfig(config);
  console.log(`Configuração ........ ${faltas.length ? `FALTA: ${faltas.join(', ')}` : 'completa'}`);
  console.log(`Emissão automática .. ${config?.ativo ? 'LIGADA' : 'desligada'}${config?.emitir_desde ? ` (vendas desde ${config.emitir_desde})` : ''}`);
  if (certificado.cnpj && config?.cnpj && certificado.cnpj.slice(0, 8) !== config.cnpj.slice(0, 8)) {
    console.log('ATENÇÃO: o certificado não é do CNPJ configurado no painel.');
  }

  if (comando === 'diagnostico') return;

  if (comando !== 'teste-homologacao') {
    console.log('\nComandos: diagnostico | teste-homologacao --cpf <cpf> --nome "<nome>" [--valor 1.00] --confirmo');
    process.exitCode = 1;
    return;
  }
  if (cfg.ambiente !== 'homologacao') throw new Error('O teste só roda com NFSE_AMBIENTE=homologacao.');
  if (faltas.length) throw new Error(`Complete a configuração no painel antes: ${faltas.join(', ')}.`);
  const cpf = String(opcao('cpf') || '').replace(/\D/g, '');
  if (!cpfValido(cpf)) throw new Error('Informe um CPF válido com --cpf (o seu, para conferir a nota).');
  const nome = opcao('nome') || 'Teste NS Music';
  const valor = Number(opcao('valor') || 1);

  // Série 900 + número baseado no horário: não consome a numeração da série real.
  const numero = Math.floor(Date.now() / 1000) % 1_000_000_000;
  const nota = { id: 0, order_id: 'TESTE', order_number: 'TESTE-HOMOLOGACAO', valor, serie: 900, numero_dps: numero, tomador_cpf: cpf, tomador_nome: nome };
  const { id, xml } = prepararDps(nota, config, { ambiente: 'homologacao' });
  console.log(`\nDPS ${id}\n${xml}\n`);

  if (!args.includes('--confirmo')) {
    console.log('Nada foi enviado. Para enviar esta nota de teste à produção restrita, repita com --confirmo.');
    return;
  }
  const sefin = new ClienteSefin(certificado, 'homologacao');
  const r = await sefin.emitir(assinarXml(xml, certificado));
  if (r.ok) {
    console.log(`EMITIDA em homologação. Chave de acesso: ${r.chave} · Número: ${extrairNumeroNfse(r.xml)}`);
    if (r.alertas?.length) console.log('Alertas:', JSON.stringify(r.alertas));
  } else {
    console.log(`REJEITADA (HTTP ${r.status}):`);
    for (const e of r.erros) console.log(` - ${e.codigo} ${e.descricao}${e.complemento ? ` (${e.complemento})` : ''}`);
    process.exitCode = 2;
  }
}

main().catch((e) => { console.error(`Erro: ${e.message}`); process.exitCode = 1; });
