import { describe, it, expect } from 'vitest';
import { selecionarConversasDm, montarMensagemDm, normalizarConfigDm, podarRespondidas, MENSAGEM_PADRAO } from '@/lib/dmAutomacao';

const AGORA = Date.parse('2026-12-13T22:00:00Z');
const min = (n) => new Date(AGORA - n * 60000).toISOString();
const PAGINA = '111111';
const IG = '222222';
const base = { proprios: [PAGINA, IG], desdeIso: min(600), respondidas: {}, agora: AGORA };
const conversa = (id, mensagens) => ({ id, mensagens });

describe('selecionarConversasDm', () => {
  it('responde quando a última mensagem é do cliente e ninguém respondeu', () => {
    const r = selecionarConversasDm([conversa('c1', [{ deId: '999999', deUsuario: 'maria', em: min(5), texto: 'quanto custa?' }])], base);
    expect(r).toEqual([{ conversaId: 'c1', destinatarioId: '999999', usuario: 'maria', texto: 'quanto custa?', em: min(5) }]);
  });

  it('fica quieto se a última mensagem é nossa', () => {
    const r = selecionarConversasDm([conversa('c1', [{ deId: '999999', em: min(10) }, { deId: IG, em: min(2) }])], base);
    expect(r).toEqual([]);
  });

  it('fica quieto se o dono respondeu nas últimas 24 h, mesmo com o cliente falando depois', () => {
    const r = selecionarConversasDm([conversa('c1', [{ deId: PAGINA, em: min(120) }, { deId: '999999', em: min(3) }])], base);
    expect(r).toEqual([]);
  });

  it('não repete o aviso para a mesma conversa em 24 h', () => {
    const r = selecionarConversasDm([conversa('c1', [{ deId: '999999', em: min(3) }])], { ...base, respondidas: { c1: min(300) } });
    expect(r).toEqual([]);
  });

  it('ignora mensagem de antes de ligar a automação e fora da janela de 24 h', () => {
    const antes = selecionarConversasDm([conversa('c1', [{ deId: '999999', em: min(700) }])], base);
    const velha = selecionarConversasDm([conversa('c2', [{ deId: '999999', em: min(60 * 30) }])], { ...base, desdeIso: null });
    expect(antes).toEqual([]);
    expect(velha).toEqual([]);
  });

  it('responde de novo depois de mais de 24 h sem conversa nossa', () => {
    const r = selecionarConversasDm([conversa('c1', [{ deId: IG, em: min(60 * 30) }, { deId: '999999', em: min(1) }])], { ...base, desdeIso: null, respondidas: { c1: min(60 * 30) } });
    expect(r.map((x) => x.conversaId)).toEqual(['c1']);
  });
});

describe('montarMensagemDm', () => {
  it('troca site, WhatsApp e preço', () => {
    const t = montarMensagemDm(MENSAGEM_PADRAO, { whatsapp: '(94) 99108-1351' });
    expect(t).toContain('nsmusic.ia.br');
    expect(t).toContain('wa.me/5594991081351');
    expect(t).toContain('R$ 9,99');
    expect(t).not.toMatch(/\{(site|whatsapp|preco)\}/);
  });

  it('sem WhatsApp configurado usa o número padrão de suporte', () => {
    expect(montarMensagemDm('{whatsapp}', { whatsapp: '' })).toMatch(/^wa\.me\/55\d{10,11}$/);
  });
});

describe('config e estado', () => {
  it('config vazia vem desligada com a mensagem padrão', () => {
    expect(normalizarConfigDm(null)).toMatchObject({ instagramLigado: false, facebookLigado: false, mensagem: MENSAGEM_PADRAO });
  });
  it('poda conversas avisadas há mais de 7 dias', () => {
    expect(Object.keys(podarRespondidas({ a: min(10), b: min(60 * 24 * 8) }, AGORA))).toEqual(['a']);
  });
});
