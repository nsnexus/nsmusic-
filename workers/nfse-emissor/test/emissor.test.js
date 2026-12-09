import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignedXml } from 'xml-crypto';
import { carregarCertificadoA1 } from '../src/certificado.js';
import { assinarXml } from '../src/assinatura.js';
import { emitirNota, executarCiclo, pendenciasConfig } from '../src/emissor.js';
import { prepararDps } from '../src/emissor.js';
import { gerarPfxFalso, bancoFalso, notaBase, configBase } from './apoio.js';

const pfx = gerarPfxFalso();
const certificado = carregarCertificadoA1(pfx.caminho, pfx.senha);

test('lê CNPJ e validade do certificado; senha errada dá mensagem clara', () => {
  assert.equal(certificado.cnpj, '12345678000195');
  assert.match(certificado.titular, /EMPRESA TESTE/);
  assert.throws(() => carregarCertificadoA1(pfx.caminho, 'errada'), /senha incorreta/);
});

test('assinatura RSA-SHA256 válida, logo após infDPS, referenciando o Id', () => {
  const { id, xml } = prepararDps({ ...notaBase, serie: 1, numero_dps: 5 }, configBase, { ambiente: 'homologacao' });
  const assinado = assinarXml(xml, certificado);
  assert.match(assinado, /<\/infDPS><Signature xmlns="http:\/\/www\.w3\.org\/2000\/09\/xmldsig#">/);
  assert.match(assinado, new RegExp(`URI="#${id}"`));
  assert.match(assinado, /rsa-sha256/);
  assert.match(assinado, /<X509Certificate>/);
  const v = new SignedXml({ publicCert: certificado.certificadoPem });
  const sig = /<Signature[\s\S]*<\/Signature>/.exec(assinado)[0];
  v.loadSignature(sig);
  assert.equal(v.checkSignature(assinado), true);
});

function sefinFalsa(comportamento) {
  const chamadas = [];
  return {
    chamadas,
    async chavePorDps(id) { chamadas.push(['GET', id]); return comportamento.existente || null; },
    async consultarNfse(chave) { chamadas.push(['NFSE', chave]); return { chave, xml: '<NFSe><nNFSe>77</nNFSe></NFSe>' }; },
    async emitir(xml) { chamadas.push(['POST', xml.length]); return comportamento.emitir; },
  };
}
const log = { info() {}, warn() {}, error() {} };

test('emite: numera, grava id da DPS e finaliza com chave e número', async () => {
  const banco = bancoFalso();
  const sefin = sefinFalsa({ emitir: { ok: true, chave: 'CHAVE1', xml: '<NFSe><nNFSe>15</nNFSe></NFSe>', alertas: [] } });
  const r = await emitirNota({ ...notaBase }, { banco, sefin, certificado, config: configBase, ambiente: 'producao', log });
  assert.equal(r, 'EMITIDA');
  const n = banco.estado.notas.get(7);
  assert.equal(n.status, 'EMITIDA');
  assert.equal(n.chave_acesso, 'CHAVE1');
  assert.equal(n.numero_nfse, '15');
  assert.equal(n.numero_dps, 1);
  assert.equal(n.id_dps.length, 45);
  assert.deepEqual(sefin.chamadas.map((c) => c[0]), ['GET', 'POST']);
});

test('idempotente: se a DPS já virou nota, não reenvia', async () => {
  const banco = bancoFalso();
  const sefin = sefinFalsa({ existente: 'CHAVE-ANTIGA' });
  const r = await emitirNota({ ...notaBase, serie: 1, numero_dps: 9, id_dps: 'x', tentativas: 1 }, { banco, sefin, certificado, config: configBase, ambiente: 'producao', log });
  assert.equal(r, 'EMITIDA');
  assert.equal(banco.estado.notas.get(7).chave_acesso, 'CHAVE-ANTIGA');
  assert.ok(!sefin.chamadas.some((c) => c[0] === 'POST'));
});

test('rejeição de regra vira ERRO com código e descrição', async () => {
  const banco = bancoFalso();
  const sefin = sefinFalsa({ emitir: { ok: false, status: 400, transitorio: false, erros: [{ codigo: 'E0310', descricao: 'Código de tributação inválido' }] } });
  const r = await emitirNota({ ...notaBase }, { banco, sefin, certificado, config: configBase, ambiente: 'producao', log });
  assert.equal(r, 'ERRO');
  assert.match(banco.estado.notas.get(7).erro, /E0310 — Código de tributação inválido/);
});

test('erro passageiro volta para a fila com nova tentativa agendada', async () => {
  const banco = bancoFalso();
  const sefin = sefinFalsa({ emitir: { ok: false, status: 503, transitorio: true, erros: [{ codigo: 'HTTP503', descricao: 'indisponível' }] } });
  const r = await emitirNota({ ...notaBase }, { banco, sefin, certificado, config: configBase, ambiente: 'producao', log });
  assert.equal(r, 'PENDENTE');
  const n = banco.estado.notas.get(7);
  assert.equal(n.tentativas, 1);
  assert.ok(new Date(n.proxima_tentativa_em) > new Date());
});

test('falha de rede antes da resposta volta para a fila (sem nota em dobro)', async () => {
  const banco = bancoFalso();
  const sefin = { async chavePorDps() { const e = new Error('ECONNRESET'); e.transitorio = true; throw e; } };
  const r = await emitirNota({ ...notaBase }, { banco, sefin, certificado, config: configBase, ambiente: 'producao', log });
  assert.equal(r, 'PENDENTE');
});

test('ciclo: homologação nunca mexe na fila de vendas', async () => {
  const banco = bancoFalso();
  banco.estado.fila = [{ ...notaBase }];
  const sefin = sefinFalsa({ emitir: { ok: true, chave: 'C', xml: '<x/>' } });
  const r = await executarCiclo({ banco, sefin, certificado, ambiente: 'homologacao', log });
  assert.equal(r.motivo, 'homologacao');
  assert.equal(sefin.chamadas.length, 0);
  assert.match(banco.estado.config.emissor_mensagem, /homologação/);
});

test('ciclo: desligado, config incompleta ou certificado de outro CNPJ não emitem', async () => {
  const sefin = sefinFalsa({ emitir: { ok: true, chave: 'C', xml: '<x/>' } });
  const desligado = bancoFalso({ ...configBase, ativo: false });
  assert.equal((await executarCiclo({ banco: desligado, sefin, certificado, ambiente: 'producao', log })).motivo, 'desligado');
  const incompleto = bancoFalso({ ...configBase, codigo_tributacao_nacional: null });
  assert.equal((await executarCiclo({ banco: incompleto, sefin, certificado, ambiente: 'producao', log })).motivo, 'config');
  const outro = bancoFalso({ ...configBase, cnpj: '99999999000191' });
  assert.equal((await executarCiclo({ banco: outro, sefin, certificado, ambiente: 'producao', log })).motivo, 'certificado');
  assert.equal(sefin.chamadas.length, 0);
  assert.deepEqual(pendenciasConfig({ ...configBase, cnpj: '' }), ['CNPJ']);
});

test('ciclo em produção emite o lote reservado', async () => {
  const banco = bancoFalso();
  banco.estado.fila = [{ ...notaBase, id: 1 }, { ...notaBase, id: 2, tomador_cpf: '52998224725', tomador_nome: 'Ana' }];
  const sefin = sefinFalsa({ emitir: { ok: true, chave: 'C', xml: '<NFSe><nNFSe>1</nNFSe></NFSe>' } });
  const r = await executarCiclo({ banco, sefin, certificado, ambiente: 'producao', log });
  assert.equal(r.EMITIDA, 2);
  assert.equal(banco.estado.notas.get(2).tomador_cpf, '52998224725');
  assert.equal(banco.estado.notas.get(1).tomador_cpf, null);
});
