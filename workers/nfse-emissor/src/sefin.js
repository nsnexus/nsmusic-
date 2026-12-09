// Cliente da API da Sefin Nacional (Emissor Público Nacional), com mTLS usando o certificado A1.
// A verificação do certificado do servidor fica LIGADA.
import { Agent, request } from 'node:https';
import { gzipSync, gunzipSync } from 'node:zlib';

export const AMBIENTES = {
  producao: { tpAmb: 1, url: 'https://sefin.nfse.gov.br/SefinNacional' },
  homologacao: { tpAmb: 2, url: 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional' },
};

export const xmlParaGzipB64 = (xml) => gzipSync(Buffer.from(xml, 'utf8')).toString('base64');

/** A Sefin às vezes devolve Base64(GZip(xml)) e às vezes Base64(Base64(GZip(xml))). */
export function decodificarXml(conteudo) {
  let atual = String(conteudo || '').trim();
  for (let i = 0; i < 4; i++) {
    if (atual.startsWith('<')) return atual;
    const bytes = Buffer.from(atual, 'base64');
    atual = (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString('utf8').trim();
  }
  if (atual.startsWith('<')) return atual;
  throw new Error('Não consegui decodificar o XML devolvido pela Sefin.');
}

const extrairErros = (json) => (json?.erros || (json?.erro ? [json.erro] : []))
  .map((e) => ({ codigo: e.codigo || e.Codigo || '', descricao: e.descricao || e.Descricao || '', complemento: e.complemento || e.Complemento || '' }));

export class ClienteSefin {
  constructor(certificado, ambiente, { tempoLimiteMs = 60000, http } = {}) {
    if (!AMBIENTES[ambiente]) throw new Error(`Ambiente NFS-e inválido: ${ambiente}`);
    this.base = AMBIENTES[ambiente].url;
    this.http = http || this.criarHttp(certificado, tempoLimiteMs);
  }

  criarHttp(certificado, tempoLimiteMs) {
    const agente = new Agent({ key: certificado.chavePrivadaPem, cert: certificado.cadeiaPem, keepAlive: true });
    return (metodo, url, corpoJson) => new Promise((resolver, rejeitar) => {
      const corpo = corpoJson === undefined ? undefined : JSON.stringify(corpoJson);
      const req = request(url, {
        method: metodo,
        agent: agente,
        timeout: tempoLimiteMs,
        headers: { Accept: 'application/json', ...(corpo ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(corpo) } : {}) },
      }, (res) => {
        const partes = [];
        res.on('data', (p) => partes.push(p));
        res.on('end', () => resolver({ status: res.statusCode || 0, corpo: Buffer.concat(partes).toString('utf8') }));
      });
      req.on('timeout', () => req.destroy(new Error(`Tempo esgotado falando com a Sefin (${tempoLimiteMs / 1000}s).`)));
      req.on('error', rejeitar);
      if (corpo) req.write(corpo);
      req.end();
    });
  }

  /** GET /dps/{id}: chave de acesso se a DPS já virou NFS-e; null se não existe (404). */
  async chavePorDps(idDps) {
    const r = await this.http('GET', `${this.base}/dps/${idDps}`);
    if (r.status === 404) return null;
    if (r.status === 200) {
      const json = JSON.parse(r.corpo || '{}');
      return json.chaveAcesso || null;
    }
    const erro = new Error(`Sefin respondeu HTTP ${r.status} ao consultar a DPS.`);
    erro.status = r.status;
    erro.transitorio = r.status === 0 || r.status === 429 || r.status >= 500;
    throw erro;
  }

  /** GET /nfse/{chave}: XML completo da NFS-e. */
  async consultarNfse(chave) {
    const r = await this.http('GET', `${this.base}/nfse/${chave}`);
    if (r.status !== 200) {
      const erro = new Error(`Sefin respondeu HTTP ${r.status} ao consultar a NFS-e.`);
      erro.transitorio = r.status === 0 || r.status === 429 || r.status >= 500;
      throw erro;
    }
    const json = JSON.parse(r.corpo || '{}');
    return { chave: json.chaveAcesso || chave, xml: decodificarXml(json.nfseXmlGZipB64) };
  }

  /**
   * POST /nfse: envia a DPS assinada. Gera NFS-e de verdade no ambiente configurado.
   * @returns {{ok:true, chave, xml, alertas} | {ok:false, status, erros, transitorio}}
   */
  async emitir(xmlAssinado) {
    const r = await this.http('POST', `${this.base}/nfse`, { dpsXmlGZipB64: xmlParaGzipB64(xmlAssinado) });
    let json = null;
    try { json = JSON.parse(r.corpo || '{}'); } catch { json = null; }
    if (r.status === 201 && json?.chaveAcesso && json?.nfseXmlGZipB64) {
      return { ok: true, chave: json.chaveAcesso, xml: decodificarXml(json.nfseXmlGZipB64), alertas: json.alertas || [] };
    }
    const erros = extrairErros(json);
    return {
      ok: false,
      status: r.status,
      erros: erros.length ? erros : [{ codigo: `HTTP${r.status}`, descricao: String(r.corpo || '').slice(0, 300) }],
      // Sem resposta, 429 e 5xx: tenta de novo mais tarde. 4xx com erro de regra: precisa de gente.
      transitorio: r.status === 0 || r.status === 429 || r.status >= 500 || !json,
    };
  }
}
