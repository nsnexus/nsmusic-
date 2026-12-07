// Ciclo do emissor: enfileira pagamentos novos, reserva um lote e emite cada nota.
import { montarXmlDps, dataBrasilia, cpfValido, extrairNumeroNfse, limparTexto } from './dps.js';
import { assinarXml } from './assinatura.js';
import { AMBIENTES } from './sefin.js';

export const VERSAO = 'nsmusic-nfse-1.0';
export const MAX_TENTATIVAS = 8;

/** O que falta na configuração para poder emitir (lista vazia = pronta). */
export function pendenciasConfig(c) {
  const faltas = [];
  if (!c) return ['configuração não encontrada (rode a migração 20261207_notas_fiscais.sql)'];
  if (!/^\d{14}$/.test(c.cnpj || '')) faltas.push('CNPJ');
  if (!/^\d{7}$/.test(c.codigo_municipio || '')) faltas.push('código IBGE do município');
  if (!/^\d{6}$/.test(c.codigo_tributacao_nacional || '')) faltas.push('código de tributação nacional (cTribNac)');
  if (!limparTexto(c.descricao_servico, 2000)) faltas.push('descrição do serviço');
  return faltas;
}

/** Espera antes da próxima tentativa de um erro passageiro: 2, 4, 8… até 60 min. */
export const atrasoTentativaMin = (tentativas) => Math.min(60, 2 ** Math.max(1, tentativas));

const descreverErros = (erros) => (erros || [])
  .map((e) => [e.codigo, e.descricao, e.complemento].filter(Boolean).join(' — '))
  .join(' | ')
  .slice(0, 1000);

/** Monta a DPS de uma nota reservada (dados vindos de nfse_reservar). */
export function prepararDps(nota, config, { ambiente, agora = new Date() }) {
  const cpf = String(nota.tomador_cpf || '').replace(/\D/g, '');
  const tomador = cpf && cpfValido(cpf)
    ? { cpf, nome: limparTexto(nota.tomador_nome || nota.customer_name || 'Consumidor', 150) }
    : undefined;
  const pedido = nota.order_number || nota.order_id;
  const descricao = `${limparTexto(config.descricao_servico, 1900)} Pedido ${pedido}.`;
  const dhEmi = new Date(agora.getTime() - 60000); // 1 min de folga: Sefin recusa emissão "no futuro"
  const pago = nota.paid_at ? new Date(nota.paid_at) : dhEmi;
  return montarXmlDps({
    tpAmb: AMBIENTES[ambiente].tpAmb,
    dhEmi,
    verAplic: VERSAO,
    serie: Number(nota.serie),
    numero: Number(nota.numero_dps),
    dCompet: dataBrasilia(pago <= dhEmi ? pago : dhEmi),
    prestador: {
      cnpj: config.cnpj,
      inscricaoMunicipal: config.inscricao_municipal || undefined,
      codigoMunicipio: config.codigo_municipio,
      opSimpNac: Number(config.op_simp_nac),
      regApTribSN: config.reg_ap_trib_sn ? Number(config.reg_ap_trib_sn) : undefined,
      regEspTrib: Number(config.reg_esp_trib || 0),
    },
    tomador,
    servico: {
      codigoMunicipioPrestacao: config.codigo_municipio,
      cTribNac: config.codigo_tributacao_nacional,
      cTribMun: config.codigo_tributacao_municipal || undefined,
      cNBS: config.codigo_nbs || undefined,
      descricao,
    },
    valores: {
      valor: Number(nota.valor),
      percentualTributosSN: config.percentual_tributos_sn ?? undefined,
    },
  });
}

/**
 * Emite UMA nota já reservada (status EMITINDO). Nunca lança: registra o resultado no banco.
 * Idempotente: antes de enviar, pergunta à Sefin se a DPS já virou nota (emissor caiu no meio).
 */
export async function emitirNota(nota, { banco, sefin, certificado, config, ambiente, agora = () => new Date(), log = console }) {
  try {
    let n = { ...nota };
    if (!n.numero_dps) {
      const num = await banco.rpc('nfse_proximo_numero');
      n = { ...n, serie: num.serie, numero_dps: num.numero };
    }
    const { id, xml } = prepararDps(n, config, { ambiente, agora: agora() });
    if (!n.id_dps) {
      await banco.atualizarNota(n.id, { serie: n.serie, numero_dps: n.numero_dps, id_dps: id, ambiente });
    }

    const tomador = /<toma>/.test(xml);
    const finalizar = async (chave, xmlNfse) => {
      await banco.atualizarNota(n.id, {
        status: 'EMITIDA', chave_acesso: chave, numero_nfse: extrairNumeroNfse(xmlNfse), xml_nfse: xmlNfse,
        tomador_cpf: tomador ? String(n.tomador_cpf).replace(/\D/g, '') : null,
        tomador_nome: tomador ? n.tomador_nome || n.customer_name || null : null,
        erro: null, emitida_em: new Date().toISOString(), emitindo_desde: null, ambiente,
      });
      log.info?.(`[nfse] Nota ${n.id} emitida (pedido ${n.order_number || n.order_id}).`);
      return 'EMITIDA';
    };

    const jaExiste = await sefin.chavePorDps(id);
    if (jaExiste) {
      const nfse = await sefin.consultarNfse(jaExiste);
      return await finalizar(nfse.chave, nfse.xml);
    }

    const assinado = assinarXml(xml, certificado);
    const r = await sefin.emitir(assinado);
    if (r.ok) return await finalizar(r.chave, r.xml);

    const tentativas = Number(n.tentativas || 0) + 1;
    const mensagem = descreverErros(r.erros) || `HTTP ${r.status}`;
    if (r.transitorio && tentativas < MAX_TENTATIVAS) {
      await banco.atualizarNota(n.id, {
        status: 'PENDENTE', tentativas, erro: mensagem, emitindo_desde: null,
        proxima_tentativa_em: new Date(Date.now() + atrasoTentativaMin(tentativas) * 60000).toISOString(),
      });
      log.warn?.(`[nfse] Nota ${n.id}: erro passageiro (${mensagem}); nova tentativa depois.`);
      return 'PENDENTE';
    }
    await banco.atualizarNota(n.id, { status: 'ERRO', tentativas, erro: mensagem, emitindo_desde: null });
    log.warn?.(`[nfse] Nota ${n.id} rejeitada: ${mensagem}`);
    return 'ERRO';
  } catch (e) {
    // Falha de rede/banco antes de saber o resultado: volta para a fila; a consulta por DPS no
    // próximo ciclo evita nota em dobro se o envio tiver chegado à Sefin.
    const tentativas = Number(nota.tentativas || 0) + 1;
    const definitivo = !e.transitorio && /inválid|obrigatóri|deve ter|vazia/i.test(e.message || '');
    const status = definitivo || tentativas >= MAX_TENTATIVAS ? 'ERRO' : 'PENDENTE';
    try {
      await banco.atualizarNota(nota.id, {
        status, tentativas, erro: String(e.message || e).slice(0, 1000), emitindo_desde: null,
        proxima_tentativa_em: status === 'PENDENTE' ? new Date(Date.now() + atrasoTentativaMin(tentativas) * 60000).toISOString() : null,
      });
    } catch (e2) {
      log.error?.(`[nfse] Não consegui registrar a falha da nota ${nota.id}: ${e2.message}`);
    }
    log.warn?.(`[nfse] Nota ${nota.id}: ${e.message}`);
    return status;
  }
}

/** Um ciclo completo. Devolve um resumo para o log e para o painel. */
export async function executarCiclo({ banco, sefin, certificado, ambiente, lote = 5, log = console, agora = () => new Date() }) {
  const config = await banco.config();
  const faltas = pendenciasConfig(config);
  const batimento = { emissor_ambiente: ambiente, emissor_visto_em: new Date().toISOString(), emissor_versao: VERSAO };

  if (ambiente !== 'producao') {
    await banco.atualizarConfig({ ...batimento, emissor_mensagem: 'Modo homologação: a fila de vendas fica parada. Use o teste de homologação.' });
    return { emitidas: 0, motivo: 'homologacao' };
  }
  if (!config?.ativo) {
    await banco.atualizarConfig({ ...batimento, emissor_mensagem: 'Emissão desligada no painel.' });
    return { emitidas: 0, motivo: 'desligado' };
  }
  if (faltas.length) {
    await banco.atualizarConfig({ ...batimento, emissor_mensagem: `Configuração incompleta: ${faltas.join(', ')}.` });
    return { emitidas: 0, motivo: 'config' };
  }
  if (certificado.cnpj && certificado.cnpj.slice(0, 8) !== config.cnpj.slice(0, 8)) {
    await banco.atualizarConfig({ ...batimento, emissor_mensagem: `O certificado é de outro CNPJ (${certificado.cnpj}). Emissão parada.` });
    return { emitidas: 0, motivo: 'certificado' };
  }

  const enfileiradas = await banco.rpc('nfse_enfileirar');
  const reservadas = (await banco.rpc('nfse_reservar', { p_limite: lote })) || [];
  const resultado = { enfileiradas, EMITIDA: 0, PENDENTE: 0, ERRO: 0 };
  for (const nota of reservadas) {
    const status = await emitirNota(nota, { banco, sefin, certificado, config, ambiente, agora, log });
    resultado[status] = (resultado[status] || 0) + 1;
  }
  await banco.atualizarConfig({
    ...batimento,
    emissor_mensagem: `OK. Último ciclo: ${resultado.EMITIDA} emitida(s), ${resultado.ERRO} com erro, ${resultado.PENDENTE} para tentar de novo.`,
  });
  return resultado;
}
