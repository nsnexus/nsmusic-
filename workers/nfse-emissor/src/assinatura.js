// Assinatura XMLDSig "enveloped" da DPS, no padrão aceito pela Sefin Nacional:
// RSA-SHA256, digest SHA-256, canonicalização exclusiva, <Signature> logo depois de <infDPS>.
import { SignedXml } from 'xml-crypto';

const C14N_EXCLUSIVO = 'http://www.w3.org/2001/10/xml-exc-c14n#';

export function assinarXml(xml, certificado, elemento = 'infDPS') {
  const sig = new SignedXml({
    privateKey: certificado.chavePrivadaPem,
    publicCert: certificado.certificadoPem,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: C14N_EXCLUSIVO,
  });
  sig.addReference({
    xpath: `//*[local-name(.)='${elemento}']`,
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', C14N_EXCLUSIVO],
  });
  sig.computeSignature(xml, { location: { reference: `//*[local-name(.)='${elemento}']`, action: 'after' } });
  return sig.getSignedXml();
}
