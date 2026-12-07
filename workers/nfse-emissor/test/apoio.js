// Certificado e-CNPJ FALSO gerado na hora (autoassinado), só para testes offline.
import forge from 'node-forge';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function gerarPfxFalso({ cnpj = '12345678000195', senha = 'teste' } = {}) {
  const chaves = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = chaves.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86400000);
  const attrs = [{ name: 'commonName', value: `EMPRESA TESTE LTDA:${cnpj}` }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(chaves.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], senha, { algorithm: '3des' });
  const caminho = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nfse-')), 'cert.pfx');
  fs.writeFileSync(caminho, Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'));
  return { caminho, senha };
}

export const configBase = {
  id: 1, ativo: true, cnpj: '12345678000195', inscricao_municipal: null, codigo_municipio: '1505536',
  op_simp_nac: 3, reg_ap_trib_sn: 1, reg_esp_trib: 0, codigo_tributacao_nacional: '130201',
  codigo_tributacao_municipal: null, codigo_nbs: null,
  descricao_servico: 'Criação de música personalizada com inteligência artificial.',
  percentual_tributos_sn: null, serie: 1, atraso_minutos: 60, emitir_desde: '2026-12-07T00:00:00Z',
};

/** Banco em memória com as mesmas operações que o emissor usa. */
export function bancoFalso(config = configBase) {
  const notas = new Map();
  let ultimo = 0;
  const estado = { config: { ...config }, notas, fila: [] };
  return {
    estado,
    async config() { return estado.config; },
    async atualizarConfig(c) { Object.assign(estado.config, c); },
    async atualizarNota(id, campos) { notas.set(id, { ...(notas.get(id) || {}), ...campos }); },
    async rpc(nome) {
      if (nome === 'nfse_proximo_numero') { ultimo += 1; return { serie: estado.config.serie, numero: ultimo }; }
      if (nome === 'nfse_enfileirar') return 0;
      if (nome === 'nfse_reservar') { const f = estado.fila; estado.fila = []; return f; }
      throw new Error(`rpc desconhecida ${nome}`);
    },
  };
}

export const notaBase = {
  id: 7, payment_id: 70, order_id: 'ord_abc', valor: 16.9, serie: null, numero_dps: null, id_dps: null,
  tentativas: 0, paid_at: '2026-12-07T13:10:00Z', sku: 'combo', order_number: 'NS-ABC123', customer_name: 'Maria Souza',
  tomador_cpf: null, tomador_nome: null,
};
