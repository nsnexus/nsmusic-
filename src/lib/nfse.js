// Notas fiscais (NFS-e) — regras usadas pelas rotas do site e pelo painel.
// A emissão em si roda na VPS (workers/nfse-emissor); aqui só se lê e configura a fila.

export const URL_CONSULTA_PUBLICA_NFSE = 'https://www.nfse.gov.br/ConsultaPublica';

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

/** "52998224725" → "***.982.247-**" (nunca devolve o CPF inteiro para o navegador). */
export function mascararCpf(cpf) {
  const d = String(cpf || '').replace(/\D/g, '');
  if (d.length !== 11) return '';
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

const so = (v) => String(v ?? '').replace(/\D/g, '');
const texto = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Valida e normaliza a configuração fiscal vinda do painel. Nunca confia no navegador: só os
 * campos conhecidos passam, cada um com formato conferido.
 * @returns {{ campos: object, erros: string[] }}
 */
export function normalizarConfigNfse(entrada = {}, atual = {}) {
  const erros = [];
  const campos = {};

  if ('cnpj' in entrada) {
    const cnpj = so(entrada.cnpj);
    if (cnpj && cnpj.length !== 14) erros.push('CNPJ deve ter 14 dígitos.');
    campos.cnpj = cnpj || null;
  }
  if ('inscricao_municipal' in entrada) campos.inscricao_municipal = so(entrada.inscricao_municipal).slice(0, 15) || null;
  if ('razao_social' in entrada) campos.razao_social = texto(entrada.razao_social, 150) || null;
  if ('codigo_municipio' in entrada) {
    const c = so(entrada.codigo_municipio);
    if (c.length !== 7) erros.push('Código IBGE do município deve ter 7 dígitos.');
    else campos.codigo_municipio = c;
  }
  if ('op_simp_nac' in entrada) {
    const v = Number(entrada.op_simp_nac);
    if (![1, 2, 3].includes(v)) erros.push('Regime inválido.');
    else campos.op_simp_nac = v;
  }
  if ('reg_ap_trib_sn' in entrada) {
    const v = entrada.reg_ap_trib_sn === '' || entrada.reg_ap_trib_sn === null ? null : Number(entrada.reg_ap_trib_sn);
    if (v !== null && ![1, 2, 3].includes(v)) erros.push('Regime de apuração do Simples inválido.');
    else campos.reg_ap_trib_sn = v;
  }
  if ('codigo_tributacao_nacional' in entrada) {
    const v = so(entrada.codigo_tributacao_nacional);
    if (v && v.length !== 6) erros.push('Código de tributação nacional deve ter 6 dígitos (ex.: 130201).');
    campos.codigo_tributacao_nacional = v || null;
  }
  if ('codigo_tributacao_municipal' in entrada) {
    const v = so(entrada.codigo_tributacao_municipal);
    if (v && v.length !== 3) erros.push('Código de tributação municipal deve ter 3 dígitos.');
    campos.codigo_tributacao_municipal = v || null;
  }
  if ('codigo_nbs' in entrada) {
    const v = so(entrada.codigo_nbs);
    if (v && v.length !== 9) erros.push('Código NBS deve ter 9 dígitos.');
    campos.codigo_nbs = v || null;
  }
  if ('descricao_servico' in entrada) {
    const v = texto(entrada.descricao_servico, 1800);
    if (!v) erros.push('Descrição do serviço é obrigatória.');
    else campos.descricao_servico = v;
  }
  if ('percentual_tributos_sn' in entrada) {
    const bruto = String(entrada.percentual_tributos_sn ?? '').replace(',', '.').trim();
    if (!bruto) campos.percentual_tributos_sn = null;
    else {
      const v = Number(bruto);
      if (!Number.isFinite(v) || v < 0 || v > 100) erros.push('Percentual de tributos deve ficar entre 0 e 100.');
      else campos.percentual_tributos_sn = Math.round(v * 100) / 100;
    }
  }
  if ('atraso_minutos' in entrada) {
    const v = Number(entrada.atraso_minutos);
    if (!Number.isInteger(v) || v < 0 || v > 1440) erros.push('Espera antes de emitir deve ficar entre 0 e 1440 minutos.');
    else campos.atraso_minutos = v;
  }
  if ('ativo' in entrada) {
    campos.ativo = entrada.ativo === true;
    // Ao ligar pela primeira vez, só as vendas DAQUI PARA FRENTE recebem nota.
    if (campos.ativo && !atual.emitir_desde) campos.emitir_desde = new Date().toISOString();
  }

  // Ligar exige o mínimo para a nota sair.
  const final = { ...atual, ...campos };
  if (final.ativo) {
    if (!/^\d{14}$/.test(final.cnpj || '')) erros.push('Para ligar a emissão, informe o CNPJ.');
    if (!/^\d{6}$/.test(final.codigo_tributacao_nacional || '')) erros.push('Para ligar a emissão, informe o código de tributação nacional.');
  }
  return { campos, erros };
}
