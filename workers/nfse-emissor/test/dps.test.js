import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { montarIdDps, montarXmlDps, cpfValido, formatarValor, dataHoraBrasilia, extrairNumeroNfse } from '../src/dps.js';
import { prepararDps } from '../src/emissor.js';
import { configBase, notaBase } from './apoio.js';

test('Id da DPS tem 45 caracteres no formato oficial', () => {
  const id = montarIdDps({ codigoMunicipio: '1505536', cnpj: '12345678000195', serie: 1, numero: 42 });
  assert.equal(id, 'DPS150553621234567800019500001000000000000042');
  assert.equal(id.length, 45);
});

test('CPF: valida dígitos verificadores', () => {
  assert.equal(cpfValido('529.982.247-25'), true);
  assert.equal(cpfValido('52998224724'), false);
  assert.equal(cpfValido('11111111111'), false);
});

test('valor e data/hora em Brasília', () => {
  assert.equal(formatarValor(9.99), '9.99');
  assert.equal(formatarValor(16.9), '16.90');
  assert.throws(() => formatarValor(0));
  assert.equal(dataHoraBrasilia(new Date('2026-12-07T02:30:00Z')), '2026-12-06T23:30:00-03:00');
});

test('sem CPF não há grupo <toma>; com CPF há CPF e nome; texto é escapado', () => {
  const sem = prepararDps({ ...notaBase, serie: 1, numero_dps: 1 }, configBase, { ambiente: 'producao', agora: new Date('2026-12-07T15:00:00Z') });
  assert.doesNotMatch(sem.xml, /<toma>/);
  assert.match(sem.xml, /<tpAmb>1<\/tpAmb>/);
  assert.match(sem.xml, /<vServ>16\.90<\/vServ>/);
  assert.match(sem.xml, /Pedido NS-ABC123\./);
  assert.match(sem.xml, /<indTotTrib>0<\/indTotTrib>/);
  assert.match(sem.xml, /<dCompet>2026-12-07<\/dCompet>/);

  const com = prepararDps({ ...notaBase, serie: 1, numero_dps: 2, tomador_cpf: '52998224725', tomador_nome: 'Ana & Cia <x>' },
    { ...configBase, percentual_tributos_sn: 6 }, { ambiente: 'homologacao', agora: new Date('2026-12-07T15:00:00Z') });
  assert.match(com.xml, /<toma><CPF>52998224725<\/CPF><xNome>Ana &amp; Cia &lt;x&gt;<\/xNome><\/toma>/);
  assert.match(com.xml, /<tpAmb>2<\/tpAmb>/);
  assert.match(com.xml, /<pTotTribSN>6\.00<\/pTotTribSN>/);
});

test('CPF inválido do cliente: nota sai sem tomador (não trava a emissão)', () => {
  const r = prepararDps({ ...notaBase, serie: 1, numero_dps: 3, tomador_cpf: '12345678900', tomador_nome: 'X' }, configBase, { ambiente: 'producao' });
  assert.doesNotMatch(r.xml, /<toma>/);
});

test('falta de cTribNac é recusada antes de chegar à Receita', () => {
  assert.throws(() => montarXmlDps({
    tpAmb: 2, dhEmi: new Date(), verAplic: 'x', serie: 1, numero: 1, dCompet: '2026-12-07',
    prestador: { cnpj: '12345678000195', codigoMunicipio: '1505536', opSimpNac: 3, regEspTrib: 0 },
    servico: { descricao: 'x' }, valores: { valor: 1 },
  }), /cTribNac/);
});

test('extrai nNFSe do XML devolvido', () => {
  assert.equal(extrairNumeroNfse('<NFSe><infNFSe><nNFSe>123</nNFSe></infNFSe></NFSe>'), '123');
  assert.equal(extrairNumeroNfse(''), null);
});

test('XML passa no XSD oficial v1.01 (com e sem CPF)', { skip: !temPythonLxml() }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-'));
  const a = path.join(dir, 'sem.xml');
  const b = path.join(dir, 'com.xml');
  fs.writeFileSync(a, prepararDps({ ...notaBase, serie: 1, numero_dps: 10 }, configBase, { ambiente: 'producao' }).xml);
  fs.writeFileSync(b, prepararDps({ ...notaBase, serie: 1, numero_dps: 11, tomador_cpf: '52998224725', tomador_nome: 'Maria' },
    { ...configBase, codigo_tributacao_municipal: '001', codigo_nbs: '123456789', inscricao_municipal: '123', percentual_tributos_sn: 4.5 },
    { ambiente: 'homologacao' }).xml);
  execFileSync('python3', [new URL('./validar_xsd.py', import.meta.url).pathname, a, b], { stdio: 'pipe' });
});

function temPythonLxml() {
  try { execFileSync('python3', ['-c', 'import lxml'], { stdio: 'ignore' }); return true; } catch { return false; }
}
