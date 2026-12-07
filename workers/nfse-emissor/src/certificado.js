// Leitura do certificado A1 (.pfx/.p12) do e-CNPJ. A chave privada só existe em memória neste
// processo: nunca é gravada, logada nem enviada a lugar nenhum além do handshake TLS com a Sefin.
import fs from 'node:fs';
import forge from 'node-forge';

/** Extrai a chave e o certificado do PFX. Lança com mensagem clara se a senha estiver errada. */
export function carregarCertificadoA1(caminho, senha) {
  if (!caminho || !fs.existsSync(caminho)) {
    throw new Error(`Certificado não encontrado em ${caminho || '(NFSE_CERT_CAMINHO vazio)'}.`);
  }
  const der = fs.readFileSync(caminho).toString('binary');
  let p12;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, senha || '');
  } catch (e) {
    throw new Error('Não foi possível abrir o certificado: senha incorreta ou arquivo não é um A1 (.pfx/.p12).');
  }
  const chaves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ];
  const certs = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  if (!chaves.length || !certs.length) throw new Error('O arquivo do certificado não tem chave privada e certificado.');

  const chave = chaves[0].key;
  // O certificado do titular é o que corresponde à chave privada (os demais são da cadeia).
  const modulo = chave.n.toString(16);
  const titular = certs.find((c) => c.cert?.publicKey?.n?.toString(16) === modulo)?.cert || certs[0].cert;
  const cadeia = certs.map((c) => c.cert).filter((c) => c && c !== titular);

  const cn = titular.subject.getField('CN')?.value || '';
  // Padrão ICP-Brasil para e-CNPJ: CN = "RAZAO SOCIAL:CNPJ".
  const cnpj = (/:(\d{14})\s*$/.exec(cn) || [])[1] || null;

  return {
    chavePrivadaPem: forge.pki.privateKeyToPem(chave),
    certificadoPem: forge.pki.certificateToPem(titular),
    cadeiaPem: [titular, ...cadeia].map((c) => forge.pki.certificateToPem(c)).join('\n'),
    titular: cn.replace(/:\d{14}\s*$/, ''),
    cnpj,
    validoAte: titular.validity.notAfter,
  };
}

export function diasParaVencer(cert, agora = new Date()) {
  return Math.floor((cert.validoAte.getTime() - agora.getTime()) / 86400000);
}
