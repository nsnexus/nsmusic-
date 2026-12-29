// Ajuste feito pela atendente do WhatsApp, na própria conversa (decisão do dono em 23/12/2026):
//   - música NÃO paga: nome, letra ou ritmo de graça enquanto houver geração na cota do cliente.
//     Estourou: só depois de pagar a música;
//   - música PAGA: nome errado por erro NOSSO (o formulário tinha o nome certo) sai de graça, uma vez
//     por pedido. O resto é o ajuste pago, pelo suporte do site.
//
// Quem decide se é de graça é este arquivo, com dados do banco. A IA só escolhe o que propor.

import { regerarMusica, promptAjusteLetra, letraComparavel } from './agentTools.js';
import { calcularCota, pedidoFoiPago, pedidoGerouMusica } from './cotaGeracoes.js';
import { buscarPedidosDaPessoa, variantesDigitos } from './cotaConsulta.js';
import { lerResetDeCota } from './cotaReset.js';
import { isContactBlocked } from './blocklist.js';
import { runGeminiWithFailover } from './gemini.js';
import { getSupabaseEdge } from './supabase-edge.js';
import { getOrder, updateOrder } from './supabaseDb.js';
import { numeroDoDono } from './ownerPhone.js';
import { limparEstilo, limparVoz, temVozClonada } from './ajustePago.js';

const PREFIXO_TRAVA = 'ajuste_atendente_';
export const VALIDADE_PROPOSTA_MS = 24 * 60 * 60 * 1000;

const limparNome = (v) => String(v || '').replace(/[^\p{L}\p{M} '.-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const reNome = (nome) => new RegExp(`(?<![\\p{L}\\p{M}])${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}])`, 'giu');
const temNome = (texto, nome) => Boolean(nome) && reNome(nome).test(String(texto || '').normalize('NFC'));

export function trocarNome(texto, errado, certo) {
  return String(texto || '').normalize('NFC').replace(reNome(errado), () => certo);
}

export const letraSemMarcas = (letra) => String(letra || '').replace(/^\[[^\]]+\]\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

/** Com música antiga no pedido, a gravação nova aparece em `gerandoNovaVersao`, não no status (supabaseSync.js). */
export function estaGravando(p) {
  return p?.productionStatus === 'GERANDO_AUDIO' || Boolean(p?.gerandoNovaVersao);
}

/** O pedido é mesmo de quem está na conversa: mesmo WhatsApp, ou a pessoa mandou o código ou o link dele. */
export function podeMexer(pedido, { telefone = '', textoCliente = '' } = {}) {
  if (pedido?.dddTrocado) return true; // final do número e nome já conferidos (dddTrocado.js)
  const meus = variantesDigitos(telefone);
  if (meus.length && variantesDigitos(pedido?.customerPhone).some((v) => meus.includes(v))) return true;
  const codigo = String(pedido?.orderNumber || '').toUpperCase();
  if (codigo.length >= 6 && String(textoCliente).toUpperCase().includes(codigo)) return true;
  const id = String(pedido?.id || '');
  return id.length >= 15 && String(textoCliente).includes(id);
}

/**
 * Cota contando cada GRAVAÇÃO. A do site conta pedidos (cada um grava uma vez); aqui o mesmo pedido
 * regrava, e contar por pedido deixaria regravar sem fim. Lança se o banco falhar: na dúvida, não gasta.
 */
export async function cotaDeGravacoes(pedido, env = {}) {
  const supabase = getSupabaseEdge(env);
  if (!supabase) throw new Error('banco indisponível');
  const { pedidos, erro } = await buscarPedidosDaPessoa(supabase, { phone: pedido.customerPhone, email: pedido.customerEmail });
  if (erro) throw new Error('cota indisponível');
  const resetAt = await lerResetDeCota(pedido.customerPhone, env);
  const corte = Date.parse(resetAt || '');
  const usados = pedidos
    .filter((p) => !Number.isFinite(corte) || !(Date.parse(p.createdAt || '') < corte))
    .reduce((soma, p) => soma + Math.max(Number(p.sunoGenerationCount) || 0, pedidoGerouMusica(p) ? 1 : 0), 0);
  const { cota } = calcularCota(pedidos, { resetAt });
  return { cota, usados, bloqueado: usados >= cota };
}

/** O cliente escreveu o nome certo no pedido e a letra saiu com outro. */
export function erroNossoNoNome(pedido, errado, certo) {
  // Título trocado depois (de graça) não prova que o formulário estava certo: vale o nome original.
  const noFormulario = pedido?.homenageadoOriginal ?? pedido?.extras?.homenageadoOriginal ?? pedido?.honoreeName;
  return temNome(`${noFormulario || ''}\n${pedido?.story || ''}`, certo)
    && temNome(pedido?.lyrics, errado) && !temNome(pedido?.lyrics, certo);
}

const limparTitulo = (v) => String(v || '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ,&'.-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/**
 * Troca o "Uma canção para X" / "De Y" da página do pedido. É só texto: não grava música, não custa.
 * @returns {Promise<{ok: false, motivo: string} | {ok: true, pedido: object, para: string, de: string, nomeAntigoNaLetra: string}>}
 */
export async function trocarTitulo(pedidoId, { para = '', de = '' } = {}, env = {}) {
  const novoPara = limparTitulo(para);
  const novoDe = limparTitulo(de);
  if (novoPara.length < 2 && novoDe.length < 2) return { ok: false, motivo: 'faltam_nomes_titulo' };
  const pedido = await getOrder(pedidoId, env);
  if (!pedido) return { ok: false, motivo: 'falha' };
  const antigo = String(pedido.honoreeName || '').trim();
  const mudancas = {
    ...(novoPara.length >= 2 && novoPara !== antigo ? {
      honoreeName: novoPara,
      homenageadoOriginal: pedido.homenageadoOriginal ?? pedido.extras?.homenageadoOriginal ?? antigo,
    } : {}),
    ...(novoDe.length >= 2 && novoDe !== pedido.customerName ? { customerName: novoDe } : {}),
  };
  if (!Object.keys(mudancas).length) return { ok: false, motivo: 'titulo_ja_certo' };
  await updateOrder(pedido.id, mudancas, env);
  const novo = { ...pedido, ...mudancas };
  return {
    ok: true, pedido: novo, para: novo.honoreeName, de: novo.customerName,
    nomeAntigoNaLetra: mudancas.honoreeName && temNome(pedido.lyrics, antigo) ? antigo : '',
  };
}

/** Minutos desde que a gravação atual começou (null: sem gravação ou sem horário). */
export function minutosGravando(p, agora = Date.now()) {
  const inicio = Date.parse(p?.sunoRequestedAt || '');
  return estaGravando(p) && Number.isFinite(inicio) ? Math.max(0, Math.round((agora - inicio) / 60000)) : null;
}

/**
 * Prepara o ajuste SEM gravar nada.
 * @returns {Promise<{ok: false, motivo: string, erroNosso?: boolean} | {ok: true, proposta: object}>}
 */
export async function proporAjuste(pedido, args = {}, env = {}, { anterior = null, reescrever = runGeminiWithFailover, cota = cotaDeGravacoes } = {}) {
  const tipo = String(args.tipo || '');
  if (!pedido?.id) return { ok: false, motivo: 'sem_pedido' };
  if (estaGravando(pedido)) return { ok: false, motivo: 'gravando' };
  if (!(Array.isArray(pedido.audioFiles) && pedido.audioFiles.length) && !pedido.audioUrl) return { ok: false, motivo: 'sem_musica' };

  const base = anterior?.pedidoId === pedido.id && anterior.letra ? anterior.letra : pedido.lyrics;
  const proposta = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, pedidoId: pedido.id, tipo, em: new Date().toISOString() };

  let erroNosso = false;
  if (tipo === 'nome') {
    const errado = limparNome(args.errado).normalize('NFC');
    const certo = limparNome(args.certo).normalize('NFC');
    if (errado.length < 2 || certo.length < 2 || errado === certo) return { ok: false, motivo: 'faltam_nomes' };
    if (!temNome(base, errado)) return { ok: false, motivo: temNome(base, certo) ? 'letra_ja_certa' : 'nome_nao_esta_na_letra' };
    erroNosso = erroNossoNoNome(pedido, errado, certo);
    proposta.letra = trocarNome(base, errado, certo);
    proposta.errado = errado;
    proposta.certo = certo;
    proposta.soPronuncia = args.pronuncia === true; // só a escrita da LETRA muda; o título fica
    proposta.resumo = `${certo} no lugar de ${errado}${proposta.soPronuncia ? ' na letra, para a pronúncia sair certa' : ''}`;
    proposta.trecho = [...new Set(letraSemMarcas(proposta.letra).split('\n').filter((l) => temNome(l, certo)))].slice(0, 2).join(' / ');
  } else if (tipo === 'ritmo') {
    proposta.estilo = limparEstilo(args.estilo);
    proposta.clima = limparEstilo(args.clima) || null;
    if (proposta.estilo.length < 3 && !proposta.clima) return { ok: false, motivo: 'falta_estilo' };
    if (proposta.estilo.length < 3) proposta.estilo = null; // só o clima muda; o ritmo fica
    proposta.resumo = proposta.estilo
      ? `ritmo ${proposta.estilo}${proposta.clima ? `, clima ${proposta.clima}` : ''}`
      : `clima ${proposta.clima}, no mesmo ritmo (${pedido.musicStyle || 'atual'})`;
  } else if (tipo === 'voz') {
    if (!limparVoz(args.voz)) return { ok: false, motivo: 'falta_voz' };
    proposta.resumo = '';
  } else if (tipo === 'letra') {
    proposta.instrucao = String(args.instrucao || '').trim().slice(0, 800);
    if (proposta.instrucao.length < 3) return { ok: false, motivo: 'falta_instrucao' };
    if (!pedido.lyrics) return { ok: false, motivo: 'sem_letra' };
    proposta.resumo = `letra: ${proposta.instrucao.slice(0, 150)}`;
  } else {
    return { ok: false, motivo: 'tipo_invalido' };
  }
  // Quem canta pode mudar junto com qualquer outro ajuste, na mesma gravação.
  const voz = limparVoz(args.voz);
  if (voz) {
    if (temVozClonada(pedido)) return { ok: false, motivo: 'voz_clonada' };
    // O pedido já era com essa voz: se está pago e saiu outra, o erro é nosso e não se cobra.
    if (tipo === 'voz' && pedidoFoiPago(pedido) && limparVoz(pedido.voiceType) === voz) return { ok: false, motivo: 'voz_saiu_errada' };
    proposta.voz = voz;
    const emPalavras = voz === 'dueto' ? 'dueto (homem e mulher)' : `voz ${voz}`;
    proposta.resumo += `${proposta.resumo ? ', ' : ''}${emPalavras}`;
  }
  // Letra (ou nome) e ritmo juntos: uma gravação só.
  if (tipo !== 'ritmo') {
    const estilo = limparEstilo(args.estilo);
    const clima = limparEstilo(args.clima);
    if (estilo.length >= 3) { proposta.estilo = estilo; proposta.resumo += `, em ritmo ${estilo}`; }
    if (clima.length >= 3) { proposta.clima = clima; proposta.resumo += `, clima ${clima}`; }
  }

  if (pedidoFoiPago(pedido)) {
    if (!erroNosso) return { ok: false, motivo: 'ajuste_pago' };
    if (pedido.correcaoNomeGratisEm || pedido.extras?.correcaoNomeGratisEm) return { ok: false, motivo: 'gratis_ja_usado' };
    proposta.modo = 'erro_nosso';
  } else {
    const uso = await cota(pedido, env);
    if (uso.bloqueado) return { ok: false, motivo: 'limite' };
    proposta.modo = 'cota';
  }

  // Só reescreve (custa IA) depois de saber que o cliente tem direito.
  if (tipo === 'letra') {
    const nova = String(await reescrever(promptAjusteLetra({ homenageado: pedido.honoreeName, instrucao: proposta.instrucao, letra: base }), env) || '').trim();
    if (nova.length < 40 || letraComparavel(nova) === letraComparavel(base)) return { ok: false, motivo: 'letra_nao_mudou' };
    proposta.letra = nova;
  }
  return { ok: true, proposta };
}

async function avisarFalha(pedido, proposta, motivo, env) {
  try {
    const { sendWApiTextMessage } = await import('./whatsapp.js');
    await sendWApiTextMessage(numeroDoDono(env), `⚠️ *Ajuste combinado no WhatsApp não gravou*\n\nPedido: ${pedido.orderNumber || pedido.id}\nAjuste: ${proposta.resumo}\nMotivo: ${motivo}`, env);
  } catch (err) {
    console.warn('[ajusteAtendente] Aviso ao dono não saiu:', err?.message);
  }
}

/**
 * A chave é única no banco: quem inserir primeiro grava, o outro para. É por pedido e versão atual
 * (contador de gravações), então dois "sim" juntos nunca gravam duas vezes. Trava esquecida por uma
 * queda no meio do caminho vence em 10 minutos.
 */
async function travar(supabase, pedido) {
  const chave = `${PREFIXO_TRAVA}${pedido.id}_${Number(pedido.sunoGenerationCount) || 0}`;
  const inserir = () => supabase.from('config').insert({ chave, valor: { em: new Date().toISOString() }, updated_at: new Date().toISOString() });
  let { error } = await inserir();
  const repetida = (e) => e?.code === '23505' || /duplicate/i.test(e?.message || '');
  if (repetida(error)) {
    const { data } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
    if (Date.now() - Date.parse(data?.valor?.em || '') < 10 * 60 * 1000) return { motivo: 'gravando' };
    await supabase.from('config').delete().eq('chave', chave);
    ({ error } = await inserir());
  }
  if (error) return { motivo: repetida(error) ? 'gravando' : 'banco' };
  return { chave };
}

/** Grava a proposta aprovada, no máximo UMA vez. */
export async function gravarAjuste(proposta, env = {}, { regerar = regerarMusica, cota = cotaDeGravacoes, avisar = avisarFalha } = {}) {
  if (!proposta?.id || !(Date.now() - Date.parse(proposta.em) < VALIDADE_PROPOSTA_MS)) return { ok: false, motivo: 'proposta_vencida' };
  const supabase = getSupabaseEdge(env);
  const pedido = supabase ? await getOrder(proposta.pedidoId, env) : null;
  if (!pedido) return { ok: false, motivo: 'banco' };
  if (estaGravando(pedido)) return { ok: false, motivo: 'gravando' };
  if ((await isContactBlocked(pedido.customerPhone, pedido.customerEmail, env)).blocked) return { ok: false, motivo: 'bloqueado' };
  if (proposta.modo === 'erro_nosso') {
    if (pedido.correcaoNomeGratisEm || pedido.extras?.correcaoNomeGratisEm) return { ok: false, motivo: 'gratis_ja_usado' };
  } else if (!pedidoFoiPago(pedido) && (await cota(pedido, env)).bloqueado) {
    return { ok: false, motivo: 'limite' };
  }

  const travado = await travar(supabase, pedido);
  if (travado.motivo) return { ok: false, motivo: travado.motivo };

  const antes = {
    lyrics: pedido.lyrics, honoreeName: pedido.honoreeName, musicStyle: pedido.musicStyle, musicMood: pedido.musicMood,
    voiceType: pedido.voiceType, sunoPrompt: pedido.sunoPrompt || null, correcaoNomeGratisEm: pedido.correcaoNomeGratisEm || null,
  };
  let r;
  try {
    const agora = new Date().toISOString();
    const mudancas = {
      ...(proposta.letra ? { lyrics: proposta.letra, lyricsAjustadaEm: agora } : {}),
      ...(proposta.tipo === 'nome' && !proposta.soPronuncia ? { honoreeName: trocarNome(pedido.honoreeName, proposta.errado, proposta.certo), homenageadoOriginal: pedido.homenageadoOriginal ?? pedido.extras?.homenageadoOriginal ?? pedido.honoreeName ?? null } : {}),
      ...(proposta.modo === 'erro_nosso' ? { correcaoNomeGratisEm: agora } : {}),
    };
    if (Object.keys(mudancas).length) await updateOrder(pedido.id, mudancas, env);
    r = await regerar({ ...pedido, ...mudancas }, {
      novoEstilo: proposta.estilo || null,
      novoClima: proposta.clima || null,
      novaVoz: proposta.voz || null,
      manterBatida: Boolean(proposta.letra),
      cotaConferida: true,
      registro: { tipo: ['ritmo', 'voz'].includes(proposta.tipo) ? proposta.tipo : 'letra', pedido: `WhatsApp: ${proposta.resumo}` },
    }, env);
  } catch (err) {
    console.warn('[ajusteAtendente] Falha ao gravar:', err?.message);
    r = { ok: false, motivo: 'erro' };
  }
  if (r.ok) return { ok: true };

  // Não gravou: a letra e o ritmo voltam, senão o pedido mostra uma letra que a música não canta.
  await supabase.from('config').delete().eq('chave', travado.chave);
  await updateOrder(pedido.id, antes, env).catch((e) => console.warn('[ajusteAtendente] Não desfez a mudança:', e?.message));
  await avisar(pedido, proposta, r.motivo || 'erro', env);
  return { ok: false, motivo: 'falha' };
}
