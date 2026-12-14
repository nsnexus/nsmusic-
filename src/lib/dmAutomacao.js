// Resposta automática no Direct do Instagram e no Messenger da Página (pedido do dono, 13/12/2026).
//
// O robô NÃO atende pela DM: ele só manda o link do site (para criar a música) e o WhatsApp de
// suporte (para quem já fez pedido ou precisa de ajuda), para a mensagem não ficar sem resposta
// quando o dono não vê o Direct. Texto fixo, sem IA.
//
// Roda de carona no agendador do /api/cron/recover (a cada 15 min), como os comentários.
//
// Travas:
//   - só conversa em que a ÚLTIMA mensagem é do cliente, feita depois de ligar a automação e dentro
//     da janela de 24 h da Meta (fora dela a Meta recusa a resposta);
//   - se a Página/o perfil (o dono na mão ou o próprio robô) mandou mensagem naquela conversa nas
//     últimas 24 h, o robô fica quieto: não atropela conversa que o dono já está tocando e não
//     repete o aviso a cada mensagem do cliente;
//   - o estado (`respondidas`) guarda quando cada conversa recebeu o aviso, como segunda garantia;
//   - teto de respostas por passada.
//
// Guardado na tabela `config` do Supabase, em `meta_dm_automation` (o que o dono liga no painel) e
// `meta_dm_automation_state` (o que o robô anota). O token é o mesmo da automação de comentários.

import { carregarContexto } from './instagramAutomacao.js';
import { listarPaginas, escolherPagina } from './facebookGraph.js';
import { listarConversas, enviarDm } from './metaDm.js';
import { explicarErroMeta } from './instagramGraph.js';
import { lerConfigSite, normalizarNumeroWhatsapp, WHATSAPP_SUPORTE_PADRAO } from './configSite.js';
import { DOMINIO_CANONICO } from './siteUrl.js';
import { SKU_PRICES } from './pricing.js';

export const CHAVE_CONFIG_DM = 'meta_dm_automation';
export const CHAVE_ESTADO_DM = 'meta_dm_automation_state';

const DIA_MS = 24 * 3600 * 1000;
// A Meta aceita resposta até 24 h depois da última mensagem do cliente; a margem evita a recusa.
const JANELA_MS = 23 * 3600 * 1000;
const MAX_RESPONDIDAS = 2000;
const MAX_HISTORICO = 80;
const MAX_POR_EXECUCAO = 15;

const SITE = DOMINIO_CANONICO.replace(/^https?:\/\//, '');

export const MENSAGEM_PADRAO = `Oi! 😊 Aqui é da NS Music 🎵

Para criar a sua música personalizada, é só entrar no site: {site}
A música sai por {preco} e você ouve a prévia antes de pagar.

Já fez seu pedido ou precisa de ajuda? Chama a gente no WhatsApp: {whatsapp}`;

export function configPadraoDm() {
  return {
    instagramLigado: false,
    instagramLigadoEm: null,
    facebookLigado: false,
    facebookLigadoEm: null,
    mensagem: MENSAGEM_PADRAO,
  };
}

export function normalizarConfigDm(valor) {
  const base = configPadraoDm();
  const v = valor && typeof valor === 'object' ? valor : {};
  return {
    instagramLigado: v.instagramLigado === true,
    instagramLigadoEm: typeof v.instagramLigadoEm === 'string' ? v.instagramLigadoEm : null,
    facebookLigado: v.facebookLigado === true,
    facebookLigadoEm: typeof v.facebookLigadoEm === 'string' ? v.facebookLigadoEm : null,
    mensagem: typeof v.mensagem === 'string' && v.mensagem.trim() ? v.mensagem.trim().slice(0, 900) : base.mensagem,
  };
}

/** Troca {site}, {whatsapp} e {preco} pelos valores de hoje. */
export function montarMensagemDm(modelo, { whatsapp }) {
  const numero = normalizarNumeroWhatsapp(whatsapp) || WHATSAPP_SUPORTE_PADRAO;
  const preco = `R$ ${Number(SKU_PRICES.audio_only).toFixed(2).replace('.', ',')}`;
  return String(modelo || MENSAGEM_PADRAO)
    .replaceAll('{site}', SITE)
    .replaceAll('{whatsapp}', `wa.me/${numero}`)
    .replaceAll('{preco}', preco)
    .slice(0, 1000);
}

/**
 * Escolhe as conversas que devem receber o aviso. `proprios` = IDs da Página e do perfil do
 * Instagram (mensagens deles contam como "já respondido").
 * Devolve [{ conversaId, destinatarioId, usuario, texto, em }].
 */
export function selecionarConversasDm(conversas, { proprios = [], desdeIso = null, respondidas = {}, agora = Date.now() } = {}) {
  const nossos = new Set(proprios.filter(Boolean).map(String));
  const desde = desdeIso ? Date.parse(desdeIso) : NaN;
  const saida = [];
  for (const c of conversas || []) {
    const msgs = [...(c.mensagens || [])]
      .filter((m) => m.em && !Number.isNaN(Date.parse(m.em)))
      .sort((a, b) => Date.parse(b.em) - Date.parse(a.em));
    const ultima = msgs[0];
    if (!ultima || !ultima.deId || nossos.has(ultima.deId)) continue;
    const emUltima = Date.parse(ultima.em);
    if (!Number.isNaN(desde) && emUltima <= desde) continue;
    if (agora - emUltima > JANELA_MS) continue;
    const nossaRecente = msgs.some((m) => nossos.has(m.deId) && agora - Date.parse(m.em) < DIA_MS);
    if (nossaRecente) continue;
    const jaAvisada = respondidas[c.id] ? Date.parse(respondidas[c.id]) : NaN;
    if (!Number.isNaN(jaAvisada) && agora - jaAvisada < DIA_MS) continue;
    saida.push({ conversaId: c.id, destinatarioId: ultima.deId, usuario: ultima.deUsuario, texto: ultima.texto, em: ultima.em });
  }
  return saida;
}

export function podarRespondidas(respondidas, agora = Date.now(), max = MAX_RESPONDIDAS) {
  const entradas = Object.entries(respondidas || {})
    .filter(([, iso]) => agora - Date.parse(iso) < 7 * DIA_MS)
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
    .slice(0, max);
  return Object.fromEntries(entradas);
}

async function lerChave(supabase, chave) {
  const { data, error } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
  if (error) throw new Error(`Falha ao ler a configuração (${chave}).`);
  return data?.valor && typeof data.valor === 'object' ? data.valor : null;
}

async function gravarChave(supabase, chave, valor) {
  const { error } = await supabase.from('config').upsert({ chave, valor, updated_at: new Date().toISOString() });
  if (error) throw new Error(`Falha ao salvar a configuração (${chave}).`);
}

export async function lerConfigDm(supabase) {
  return normalizarConfigDm(await lerChave(supabase, CHAVE_CONFIG_DM));
}

export async function salvarConfigDm(supabase, config) {
  await gravarChave(supabase, CHAVE_CONFIG_DM, normalizarConfigDm(config));
}

export async function lerEstadoDm(supabase) {
  const v = (await lerChave(supabase, CHAVE_ESTADO_DM)) || {};
  return {
    respondidas: v.respondidas && typeof v.respondidas === 'object' ? v.respondidas : {},
    historico: Array.isArray(v.historico) ? v.historico : [],
    ultimaExecucao: v.ultimaExecucao || null,
  };
}

/**
 * Uma passada. `simular: true` (botão "Testar agora" do painel) não envia nada nem grava estado: só
 * devolve quem receberia o aviso, olhando as últimas 24 h mesmo com a automação desligada.
 */
export async function executarDm({ env = {}, simular = false, prazoMs = 20000 } = {}) {
  const limiteEm = Date.now() + prazoMs;
  const ctx = await carregarContexto(env);
  if (!ctx.supabase) return { ok: false, motivo: 'supabase_ausente', acoes: [] };
  const config = await lerConfigDm(ctx.supabase);
  const redes = [
    { rede: 'instagram', ligada: config.instagramLigado, desde: config.instagramLigadoEm },
    { rede: 'facebook', ligada: config.facebookLigado, desde: config.facebookLigadoEm },
  ].filter((r) => simular || r.ligada);
  if (!redes.length) return { ok: true, motivo: 'desligada', acoes: [] };
  if (!ctx.token) return { ok: false, motivo: 'sem_token', acoes: [] };

  let pagina;
  try {
    pagina = escolherPagina(await listarPaginas(ctx.token), { pageId: ctx.config.fbPageId, igUserId: ctx.config.igUserId });
  } catch (err) {
    console.warn('[dm] Falha ao listar as Páginas:', err.code || err.name);
    return { ok: false, motivo: 'meta_erro', erro: explicarErroMeta(err), acoes: [] };
  }
  if (!pagina) return { ok: false, motivo: 'sem_pagina', erro: 'O token não enxerga nenhuma Página do Facebook.', acoes: [] };

  const cfgSite = await lerConfigSite(env).catch(() => null);
  const texto = montarMensagemDm(config.mensagem, { whatsapp: cfgSite?.whatsappSuporte });
  const estado = await lerEstadoDm(ctx.supabase);
  const agora = Date.now();
  const proprios = [pagina.pageId, pagina.igUserId, ctx.config.igUserId];
  const acoes = [];
  const avisos = [];
  let enviadas = 0;

  for (const { rede, desde } of redes) {
    if (Date.now() > limiteEm) break;
    if (rede === 'instagram' && !pagina.igUserId) { avisos.push('A Página não tem um Instagram profissional ligado.'); continue; }
    let conversas;
    try {
      conversas = await listarConversas(pagina.token, pagina.pageId, rede, 20);
    } catch (err) {
      console.warn(`[dm] Falha ao ler as conversas (${rede}):`, err.code || err.name);
      avisos.push(`${rede === 'instagram' ? 'Instagram' : 'Facebook'}: ${explicarErroMeta(err)}`);
      continue;
    }
    const desdeIso = simular ? new Date(agora - DIA_MS).toISOString() : desde;
    const pendentes = selecionarConversasDm(conversas, { proprios, desdeIso, respondidas: estado.respondidas, agora });
    for (const p of pendentes) {
      if (Date.now() > limiteEm || enviadas >= MAX_POR_EXECUCAO) break;
      const acao = { rede, usuario: p.usuario || '', mensagemCliente: String(p.texto || '').slice(0, 140), em: new Date().toISOString() };
      if (simular) { acoes.push({ ...acao, resultado: 'responderia' }); continue; }
      try {
        await enviarDm(pagina.token, pagina.pageId, p.destinatarioId, texto);
        estado.respondidas[p.conversaId] = acao.em;
        enviadas += 1;
        acoes.push({ ...acao, resultado: 'respondida' });
      } catch (err) {
        console.warn(`[dm] Falha ao responder (${rede}):`, err.code || err.name);
        acoes.push({ ...acao, resultado: 'falhou', erro: explicarErroMeta(err) });
        // Sem permissão de mensagem: as outras conversas desta rede vão falhar igual.
        if (err.code === 10 || err.code === 200 || err.code === 230 || err.code === 551) break;
      }
    }
  }

  if (!simular) {
    const historico = [...acoes, ...estado.historico].slice(0, MAX_HISTORICO);
    await gravarChave(ctx.supabase, CHAVE_ESTADO_DM, {
      respondidas: podarRespondidas(estado.respondidas, agora),
      historico,
      ultimaExecucao: { em: new Date().toISOString(), enviadas, avisos },
    });
  }
  return { ok: true, acoes, avisos, enviadas };
}
