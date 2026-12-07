// Montagem da DPS (Declaração de Prestação de Serviço) no leiaute nacional v1.01.
// Funções puras, sem rede nem certificado: é aqui que mora o que vai para a Receita, então tudo
// tem teste (test/dps.test.js) e o XML é conferido no XSD oficial (test/schemas).
//
// Ordem dos elementos segue o XSD (TCInfDPS). Referências: gov.br/nfse → Documentação técnica.

export const NAMESPACE_NFSE = 'http://www.sped.fazenda.gov.br/nfse';
export const VERSAO_LEIAUTE = '1.01';

const escaparXml = (v) => String(v)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

/** Elemento simples; omitido quando o valor é vazio/nulo (campos opcionais do XSD). */
function el(nome, valor) {
  if (valor === undefined || valor === null || valor === '') return '';
  return `<${nome}>${escaparXml(valor)}</${nome}>`;
}

function grupo(nome, filhos, atributos = {}) {
  const conteudo = filhos.filter(Boolean).join('');
  const attrs = Object.entries(atributos).map(([k, v]) => ` ${k}="${escaparXml(v)}"`).join('');
  return `<${nome}${attrs}>${conteudo}</${nome}>`;
}

/**
 * Id da DPS = "DPS" + cMun(7) + tipo de inscrição (2 = CNPJ) + CNPJ(14) + série(5) + nDPS(15) = 45.
 */
export function montarIdDps({ codigoMunicipio, cnpj, serie, numero }) {
  if (!/^\d{7}$/.test(String(codigoMunicipio))) throw new Error('Código IBGE do município deve ter 7 dígitos.');
  if (!/^\d{14}$/.test(String(cnpj))) throw new Error('CNPJ do prestador deve ter 14 dígitos.');
  if (!Number.isInteger(serie) || serie < 1 || serie > 49999) throw new Error('Série inválida (1 a 49999).');
  if (!Number.isInteger(numero) || numero < 1) throw new Error('Número da DPS inválido.');
  const id = `DPS${codigoMunicipio}2${cnpj}${String(serie).padStart(5, '0')}${String(numero).padStart(15, '0')}`;
  if (id.length !== 45) throw new Error(`Id da DPS com tamanho inesperado (${id.length}).`);
  return id;
}

/** Data/hora em Brasília no formato AAAA-MM-DDThh:mm:ss-03:00. */
export function dataHoraBrasilia(data) {
  const local = new Date(data.getTime() - 3 * 3600 * 1000);
  return `${local.toISOString().slice(0, 19)}-03:00`;
}

/** Data (AAAA-MM-DD) em Brasília. */
export const dataBrasilia = (data) => dataHoraBrasilia(data).slice(0, 10);

/** Valor em reais (número) → "12.34". Recusa negativo/NaN. */
export function formatarValor(reais) {
  const centavos = Math.round(Number(reais) * 100);
  if (!Number.isFinite(centavos) || centavos <= 0) throw new Error(`Valor inválido: ${reais}`);
  return (centavos / 100).toFixed(2);
}

/** CPF válido (dígitos verificadores). */
export function cpfValido(cpf) {
  const d = String(cpf || '').replace(/\D/g, '');
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (base) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return dv(d.slice(0, 9)) === Number(d[9]) && dv(d.slice(0, 10)) === Number(d[10]);
}

/** Texto livre para o XML: sem caracteres de controle, espaços normalizados, tamanho máximo. */
export function limparTexto(texto, max) {
  return String(texto || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * Monta o XML da DPS (sem assinatura).
 *
 * @param {object} d
 * @param {1|2} d.tpAmb 1 = produção, 2 = homologação (produção restrita)
 * @param {Date} d.dhEmi
 * @param {string} d.verAplic
 * @param {number} d.serie
 * @param {number} d.numero
 * @param {string} d.dCompet AAAA-MM-DD
 * @param {object} d.prestador { cnpj, inscricaoMunicipal?, codigoMunicipio, opSimpNac, regApTribSN?, regEspTrib }
 * @param {object} [d.tomador] { cpf, nome }
 * @param {object} d.servico { codigoMunicipioPrestacao, cTribNac, cTribMun?, cNBS?, descricao }
 * @param {object} d.valores { valor (reais), percentualTributosSN? }
 */
export function montarXmlDps(d) {
  const p = d.prestador;
  const s = d.servico;
  const v = d.valores;
  const id = montarIdDps({ codigoMunicipio: p.codigoMunicipio, cnpj: p.cnpj, serie: d.serie, numero: d.numero });

  if (d.tomador) {
    if (!cpfValido(d.tomador.cpf)) throw new Error('CPF do tomador inválido.');
    if (!limparTexto(d.tomador.nome, 150)) throw new Error('Nome do tomador é obrigatório quando há CPF.');
  }
  const descricao = limparTexto(s.descricao, 2000);
  if (!descricao) throw new Error('Descrição do serviço vazia.');
  if (!/^\d{6}$/.test(String(s.cTribNac || ''))) throw new Error('Código de tributação nacional (cTribNac) deve ter 6 dígitos.');

  const totTrib = v.percentualTributosSN !== undefined && v.percentualTributosSN !== null && v.percentualTributosSN !== ''
    ? el('pTotTribSN', Number(v.percentualTributosSN).toFixed(2))
    : el('indTotTrib', 0);

  const infDps = grupo('infDPS', [
    el('tpAmb', d.tpAmb),
    el('dhEmi', dataHoraBrasilia(d.dhEmi)),
    el('verAplic', limparTexto(d.verAplic, 20)),
    el('serie', d.serie),
    el('nDPS', d.numero),
    el('dCompet', d.dCompet),
    el('tpEmit', 1),
    el('cLocEmi', p.codigoMunicipio),
    grupo('prest', [
      el('CNPJ', p.cnpj),
      el('IM', p.inscricaoMunicipal),
      grupo('regTrib', [
        el('opSimpNac', p.opSimpNac),
        p.opSimpNac === 3 ? el('regApTribSN', p.regApTribSN || 1) : '',
        el('regEspTrib', p.regEspTrib ?? 0),
      ]),
    ]),
    d.tomador ? grupo('toma', [
      el('CPF', String(d.tomador.cpf).replace(/\D/g, '')),
      el('xNome', limparTexto(d.tomador.nome, 150)),
    ]) : '',
    grupo('serv', [
      grupo('locPrest', [el('cLocPrestacao', s.codigoMunicipioPrestacao || p.codigoMunicipio)]),
      grupo('cServ', [
        el('cTribNac', s.cTribNac),
        el('cTribMun', s.cTribMun),
        el('xDescServ', descricao),
        el('cNBS', s.cNBS),
      ]),
    ]),
    grupo('valores', [
      grupo('vServPrest', [el('vServ', formatarValor(v.valor))]),
      grupo('trib', [
        // 1 = operação tributável; 1 = ISS não retido. Alíquota omitida: vem da parametrização do
        // município no Sistema Nacional (informar aqui sobrescreveria o parâmetro oficial).
        grupo('tribMun', [el('tribISSQN', 1), el('tpRetISSQN', 1)]),
        grupo('totTrib', [totTrib]),
      ]),
    ]),
  ], { Id: id });

  return {
    id,
    xml: `<?xml version="1.0" encoding="UTF-8"?>${grupo('DPS', [infDps], { versao: VERSAO_LEIAUTE, xmlns: NAMESPACE_NFSE })}`,
  };
}

/** Lê o número da NFS-e (nNFSe) do XML devolvido pela Sefin. */
export function extrairNumeroNfse(xmlNfse) {
  const m = /<nNFSe>(\d+)<\/nNFSe>/.exec(String(xmlNfse || ''));
  return m ? m[1] : null;
}
