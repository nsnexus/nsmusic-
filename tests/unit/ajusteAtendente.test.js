import { describe, it, expect, vi, beforeEach } from 'vitest';

const config = new Map();
const pedidosDb = new Map();
vi.mock('@/lib/supabase-edge.js', () => ({ getSupabaseEdge: () => ({ from: () => ({
  insert: async (l) => { if (config.has(l.chave)) return { error: { code: '23505' } }; config.set(l.chave, l); return {}; },
  select: () => ({ eq: (_c, k) => ({ maybeSingle: async () => ({ data: config.get(k) || null }) }) }),
  delete: () => ({ eq: async (_c, k) => { config.delete(k); return {}; } }),
}) }) }));
vi.mock('@/lib/supabaseDb.js', () => ({
  getOrder: async (id) => pedidosDb.get(id) || null,
  updateOrder: async (id, m) => { pedidosDb.set(id, { ...pedidosDb.get(id), ...m }); },
}));
let daPessoa = { pedidos: [], erro: null };
vi.mock('@/lib/cotaConsulta.js', async (original) => ({ ...(await original()), buscarPedidosDaPessoa: async () => daPessoa }));
vi.mock('@/lib/cotaReset.js', () => ({ lerResetDeCota: async () => '' }));
let bloqueado = false;
vi.mock('@/lib/blocklist.js', () => ({ isContactBlocked: async () => ({ blocked: bloqueado }) }));

const { proporAjuste, gravarAjuste, podeMexer, trocarNome, trocarTitulo, cotaDeGravacoes } = await import('@/lib/ajusteAtendente.js');
const { conversar, descreverPedido, descreverExtras, problemaNaResposta, jaAprovouNome } = await import('@/lib/personaWhatsapp.js');
const { PERSONA_PADRAO } = await import('@/lib/personaConfig.js');

const letra = '[Verso]\nTatiane, minha rainha\nLuz da casa\n[Refrão]\nOh Tatiane, eu te amo demais';
const naoPago = { id: 'p1', orderNumber: 'NS-ABC-1', customerPhone: '63984097312', honoreeName: 'Tereza', story: 'Minha mãe Tereza', lyrics: letra, audioFiles: ['https://cdn/1.mp3'], musicStyle: 'Pop', paymentStatus: 'AGUARDANDO_PAGAMENTO', productionStatus: 'AUDIO_GERADO', sunoGenerationCount: 1 };
const pago = { ...naoPago, paymentStatus: 'PAGO' };
const nome = { tipo: 'nome', errado: 'Tatiane', certo: 'Tereza' };
const ritmo = { tipo: 'ritmo', estilo: 'Sertanejo' };
const gerou = (n, extra = {}) => ({ productionStatus: 'AUDIO_GERADO', sunoGenerationCount: n, temAudio: true, paymentStatus: 'AGUARDANDO_PAGAMENTO', createdAt: '2026-12-23T00:00:00Z', ...extra });

beforeEach(() => { config.clear(); pedidosDb.clear(); bloqueado = false; daPessoa = { pedidos: [gerou(1)], erro: null }; });

describe('quem tem direito', () => {
  it('não pago, com geração sobrando: de graça', async () => {
    expect((await proporAjuste(naoPago, ritmo)).proposta.modo).toBe('cota');
  });
  it('só o clima: mantém o ritmo', async () => {
    const { proposta } = await proporAjuste(naoPago, { tipo: 'ritmo', clima: 'Emocionante' });
    expect(proposta).toMatchObject({ estilo: null, clima: 'Emocionante' });
    expect((await proporAjuste(naoPago, { tipo: 'ritmo' })).motivo).toBe('falta_estilo');
  });
  it('letra e ritmo juntos viram uma gravação só', async () => {
    const nova = `${letra}\n[Ponte]\nMais um verso para você`;
    const { proposta } = await proporAjuste(naoPago, { tipo: 'letra', instrucao: 'aumenta a letra', estilo: 'MPB' }, {}, { reescrever: async () => nova });
    expect(proposta).toMatchObject({ tipo: 'letra', estilo: 'MPB', letra: nova });
    expect(proposta.resumo).toContain('em ritmo MPB');
  });
  it('conta cada regravação, mesmo num pedido só', async () => {
    daPessoa.pedidos = [gerou(5)];
    expect(await cotaDeGravacoes(naoPago)).toMatchObject({ usados: 5, cota: 5, bloqueado: true });
    expect(await proporAjuste(naoPago, ritmo)).toEqual({ ok: false, motivo: 'limite' });
  });
  it('banco fora: não grava de graça no escuro', async () => {
    daPessoa = { pedidos: [], erro: 'fora' };
    await expect(proporAjuste(naoPago, ritmo)).rejects.toThrow();
  });
  it('pago: erro nosso no nome é grátis uma vez; o resto é ajuste pago', async () => {
    expect((await proporAjuste(pago, nome)).proposta.modo).toBe('erro_nosso');
    expect((await proporAjuste({ ...pago, correcaoNomeGratisEm: 'x' }, nome)).motivo).toBe('gratis_ja_usado');
    expect((await proporAjuste({ ...pago, honoreeName: 'Tatiane', story: 'Tatiane' }, nome)).motivo).toBe('ajuste_pago');
    expect((await proporAjuste(pago, ritmo)).motivo).toBe('ajuste_pago');
  });
  it('só mexe no pedido de quem está na conversa', () => {
    expect(podeMexer(naoPago, { telefone: '5563984097312' })).toBe(true);
    expect(podeMexer(naoPago, { telefone: '556384097312' })).toBe(true);
    expect(podeMexer(naoPago, { telefone: '5511999998888', textoCliente: 'é o da Tereza' })).toBe(false);
    expect(podeMexer(naoPago, { telefone: '', textoCliente: 'Pedido ns-abc-1' })).toBe(true);
  });
});

describe('troca do nome', () => {
  it('troca só a palavra inteira', () => {
    expect(trocarNome('Ana e Mariana, ANA!', 'Ana', 'Joana')).toBe('Joana e Mariana, Joana!');
  });
  it('pronúncia: só o acento já é mudança, e o título da página fica como está', async () => {
    const p = { ...naoPago, honoreeName: 'Taisa', lyrics: '[Verso]\nTaisa, minha flor, hoje eu canto pra você\n[Refrão]\nTaisa!' };
    const { proposta } = await proporAjuste(p, { tipo: 'nome', errado: 'Taisa', certo: 'Taísa', pronuncia: true });
    expect(proposta.letra).toContain('Taísa, minha flor');
    expect(proposta.letra).not.toContain('Taisa');
    pedidosDb.set('p1', p);
    await gravarAjuste(proposta, {}, { regerar: async () => ({ ok: true }) });
    expect(pedidosDb.get('p1')).toMatchObject({ honoreeName: 'Taisa', lyrics: proposta.letra });
  });
  it('nome que não está na letra não vira proposta', async () => {
    expect((await proporAjuste(naoPago, { ...nome, errado: 'Paula' })).motivo).toBe('nome_nao_esta_na_letra');
  });
});

describe('título da página', () => {
  const sonis = { ...pago, honoreeName: 'Sonis', customerName: 'Sonia', story: 'Homenagem de aniversário', lyrics: '[Verso]\nSonis, amor da minha vida' };
  it('troca "de" e "para" sem gravar nem tocar em pagamento e letra', async () => {
    pedidosDb.set('p1', sonis);
    expect(await trocarTitulo('p1', { para: 'Sonia', de: 'Dorival' })).toMatchObject({ ok: true, para: 'Sonia', de: 'Dorival', nomeAntigoNaLetra: 'Sonis' });
    expect(pedidosDb.get('p1')).toMatchObject({ honoreeName: 'Sonia', customerName: 'Dorival', paymentStatus: 'PAGO', lyrics: sonis.lyrics, sunoGenerationCount: 1 });
  });
  it('trocar o título não vira regravação grátis por "erro nosso"', async () => {
    pedidosDb.set('p1', sonis);
    const { pedido } = await trocarTitulo('p1', { para: 'Sonia' });
    expect((await proporAjuste(pedido, { tipo: 'nome', errado: 'Sonis', certo: 'Sonia' })).motivo).toBe('ajuste_pago');
  });
  it('aceita vários nomes e recusa vazio ou igual', async () => {
    pedidosDb.set('p1', sonis);
    expect((await trocarTitulo('p1', { para: '' })).motivo).toBe('faltam_nomes_titulo');
    expect((await trocarTitulo('p1', { para: 'Sonis' })).motivo).toBe('titulo_ja_certo');
    expect((await trocarTitulo('p1', { para: 'Lidiana, Paula & Jane' })).para).toBe('Lidiana, Paula & Jane');
  });
});

describe('gravar', () => {
  const propor = async (p, a) => { pedidosDb.set(p.id, p); return (await proporAjuste(p, a)).proposta; };

  it('dois "sim" juntos gravam uma vez só', async () => {
    const proposta = await propor(pago, nome);
    const regerar = vi.fn(async () => ({ ok: true }));
    const r = await Promise.all([gravarAjuste(proposta, {}, { regerar }), gravarAjuste(proposta, {}, { regerar })]);
    expect(regerar).toHaveBeenCalledOnce();
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(pedidosDb.get('p1').lyrics).not.toContain('Tatiane');
    expect(pedidosDb.get('p1').correcaoNomeGratisEm).toBeTruthy();
    expect(pedidosDb.get('p1').paymentStatus).toBe('PAGO');
  });
  it('falhou: devolve a letra, solta a trava e avisa o dono', async () => {
    const proposta = await propor(pago, nome);
    const avisar = vi.fn();
    expect((await gravarAjuste(proposta, {}, { regerar: async () => ({ ok: false }), avisar })).ok).toBe(false);
    expect(pedidosDb.get('p1').lyrics).toBe(letra);
    expect(pedidosDb.get('p1').correcaoNomeGratisEm).toBeNull();
    expect(avisar).toHaveBeenCalledOnce();
    expect((await gravarAjuste(proposta, {}, { regerar: async () => ({ ok: true }) })).ok).toBe(true);
  });
  it('confere o limite e o bloqueio de novo na hora de gravar', async () => {
    const proposta = await propor(naoPago, ritmo);
    const regerar = vi.fn(async () => ({ ok: true }));
    daPessoa.pedidos = [gerou(5)];
    expect((await gravarAjuste(proposta, {}, { regerar })).motivo).toBe('limite');
    daPessoa.pedidos = [gerou(1)];
    bloqueado = true;
    expect((await gravarAjuste(proposta, {}, { regerar })).motivo).toBe('bloqueado');
    expect(regerar).not.toHaveBeenCalled();
  });
});

describe('trocar a voz (24/12/2026: "pedi dueto mas não gostei")', () => {
  const dueto = { ...naoPago, voiceType: 'dueto' };
  it('não paga: prepara de graça e grava com a voz nova; se falhar, volta a antiga', async () => {
    const { ok, proposta } = await proporAjuste(dueto, { tipo: 'voz', voz: 'Voz feminina' });
    expect(ok).toBe(true);
    expect(proposta).toMatchObject({ voz: 'feminina', resumo: 'voz feminina', modo: 'cota' });
    pedidosDb.set('p1', dueto);
    const regerar = vi.fn(async () => ({ ok: true }));
    await gravarAjuste(proposta, {}, { regerar });
    expect(regerar.mock.calls[0][1]).toMatchObject({ novaVoz: 'feminina', novoEstilo: null, manterBatida: false });
  });
  it('voz e ritmo juntos numa gravação só', async () => {
    const { proposta } = await proporAjuste(dueto, { ...ritmo, voz: 'homem' });
    expect(proposta.voz).toBe('masculina');
    expect(proposta.resumo).toMatch(/^ritmo .*voz masculina$/);
  });
  it('paga cobra; mas se o pedido já era com essa voz, o erro é nosso', async () => {
    expect((await proporAjuste({ ...pago, voiceType: 'dueto' }, { tipo: 'voz', voz: 'feminina' })).motivo).toBe('ajuste_pago');
    expect((await proporAjuste({ ...pago, voiceType: 'feminina' }, { tipo: 'voz', voz: 'feminina' })).motivo).toBe('voz_saiu_errada');
  });
  it('sem dizer qual, ou com a voz do próprio cliente, não grava', async () => {
    expect((await proporAjuste(dueto, { tipo: 'voz', voz: 'outra' })).motivo).toBe('falta_voz');
    expect((await proporAjuste({ ...dueto, isCustomVoice: true }, { tipo: 'voz', voz: 'feminina' })).motivo).toBe('voz_clonada');
  });
});

describe('na conversa', () => {
  const ag = (n, args = {}) => ({ resposta: '', acao: { nome: n, args }, pedido: 'p1' });
  const fala = (resposta) => ({ resposta, acao: null, pedido: 'p1', nota: '' });
  const chamar = (passos, extra = {}, deps = {}) => {
    const ia = vi.fn();
    passos.forEach((p) => (p instanceof Error ? ia.mockRejectedValueOnce(p) : ia.mockResolvedValueOnce(p)));
    return conversar({ mensagens: ['oi'], pedidos: [naoPago], telefone: '5563984097312', ...extra }, {}, { ia, persona: PERSONA_PADRAO, conhecimento: '', gravarAjuste: async () => ({ ok: true }), ...deps }).then((r) => ({ r, ia }));
  };

  it('ritmo de música não paga: propõe, grava e conta, tudo num turno', async () => {
    const gravar = vi.fn(async () => ({ ok: true }));
    const { r } = await chamar([ag('propor_ajuste', ritmo), ag('gravar_ajuste'), fala('Prontinho, já mandei gravar em sertanejo!')], {}, { gravarAjuste: gravar });
    expect(gravar).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ gravou: true, proposta: null });
  });
  it('voz: propõe e grava no mesmo turno, sem chamar a equipe', async () => {
    const gravar = vi.fn(async () => ({ ok: true }));
    const { r } = await chamar([ag('propor_ajuste', { tipo: 'voz', voz: 'feminina' }), ag('gravar_ajuste'), fala('Prontinho, já mandei gravar com voz feminina!')], { pedidos: [{ ...naoPago, voiceType: 'dueto' }] }, { gravarAjuste: gravar });
    expect(gravar.mock.calls[0][0].voz).toBe('feminina');
    expect(r).toMatchObject({ gravou: true, acao: '' });
  });
  it('nome: não grava antes do cliente aprovar; no "sim" seguinte grava', async () => {
    const gravar = vi.fn(async () => ({ ok: true }));
    const a = await chamar([ag('propor_ajuste', nome), ag('gravar_ajuste'), fala('Fica Tereza no lugar de Tatiane. Posso gravar?')], {}, { gravarAjuste: gravar });
    expect(gravar).not.toHaveBeenCalled();
    const b = await chamar([ag('gravar_ajuste'), fala('Já mandei gravar!')], { mensagens: ['Sim'], proposta: a.r.proposta }, { gravarAjuste: gravar });
    expect(gravar).toHaveBeenCalledOnce();
    expect(b.r.gravou).toBe(true);
  });
  const pergunta = [{ de: 'atendente', texto: 'Troquei o título para Tereza. Na música ainda está “Tatiane”; quer que eu corrija na gravação também?' }];
  it('"Sim por favor" para "corrijo na gravação?" grava direto, sem perguntar de novo', async () => {
    const gravar = vi.fn(async () => ({ ok: true }));
    const { r } = await chamar([ag('propor_ajuste', nome), ag('gravar_ajuste'), fala('Já mandei gravar!')], { historico: pergunta, mensagens: ['Sim por favor', 'E já vou efetuar o pagamento'] }, { gravarAjuste: gravar });
    expect(gravar).toHaveBeenCalledOnce();
    expect(r.gravou).toBe(true);
  });
  it('só vale como aprovação para o mesmo nome e sem ressalva', () => {
    expect(jaAprovouNome(nome, pergunta, ['sim'])).toBe(true);
    expect(jaAprovouNome({ ...nome, certo: 'Teresa' }, pergunta, ['sim'])).toBe(false);
    expect(jaAprovouNome(nome, pergunta, ['sim, mas muda o ritmo'])).toBe(false);
    expect(jaAprovouNome(nome, pergunta, ['não'])).toBe(false);
    expect(jaAprovouNome(nome, [{ de: 'atendente', texto: 'Tudo bem?' }], ['sim'])).toBe(false);
  });
  it('nunca fica calada quando o cliente respondeu à pergunta dela', async () => {
    const { r } = await chamar([ag('silencio'), fala('Combinado!')], { historico: pergunta, mensagens: ['Sim por favor'] });
    expect(r.resposta).toBe('Combinado!');
  });
  it('se enrolou com a proposta pronta: pergunta ao cliente em vez de sumir', async () => {
    const { r } = await chamar([ag('propor_ajuste', nome), new Error('fora')]);
    expect(r).toMatchObject({ gravou: false, proposta: { tipo: 'nome' } });
    expect(r.resposta).toContain('Posso mandar gravar?');
  });
  it('barra "já mandei gravar" quando nada foi gravado', async () => {
    const { r, ia } = await chamar([fala('Já mandei gravar a nova versão!'), fala('Qual ritmo você prefere?')]);
    expect(ia).toHaveBeenCalledTimes(2);
    expect(r.resposta).toContain('Qual ritmo');
  });
  it('gravou e a IA caiu: o cliente é avisado mesmo assim, com o link para pagar', async () => {
    const { r } = await chamar([ag('propor_ajuste', ritmo), ag('gravar_ajuste'), new Error('fora')]);
    expect(r.resposta).toMatch(/já mandei gravar[\s\S]*finaliza o pagamento/);
  });
  it('título: troca na hora e segue a conversa', async () => {
    const trocar = vi.fn(async () => ({ ok: true, pedido: { ...pago, honoreeName: 'Sonia', customerName: 'Dorival' }, para: 'Sonia', de: 'Dorival', nomeAntigoNaLetra: '' }));
    const { r } = await chamar([ag('trocar_titulo', { para: 'Sonia', de: 'Dorival' }), fala('Prontinho, troquei o título!')], {}, { trocarTitulo: trocar });
    expect(trocar).toHaveBeenCalledWith('p1', { para: 'Sonia', de: 'Dorival' }, {});
    expect(r.gravou).toBe(true);
  });
  it('sabe há quanto tempo está gravando', () => {
    const ha = (min) => ({ ...pago, gerandoNovaVersao: true, sunoRequestedAt: new Date(Date.now() - min * 60000).toISOString() });
    expect(descreverPedido(ha(2))).toContain('VERSÃO NOVA GRAVANDO há 2 min (leva uns 5)');
    expect(descreverPedido(ha(20))).toContain('DEMORANDO DEMAIS');
    expect(descreverPedido(pago)).toContain('PRONTA');
  });
  it('acabou de mandar gravar: conta do zero, não da gravação antiga', async () => {
    const antigo = { ...naoPago, sunoRequestedAt: new Date(Date.now() - 180 * 60000).toISOString() };
    const { ia } = await chamar([ag('propor_ajuste', ritmo), ag('gravar_ajuste'), fala('Prontinho!')], { pedidos: [antigo] });
    expect(ia.mock.calls[2][1]).toContain('VERSÃO NOVA GRAVANDO há 0 min');
    expect(ia.mock.calls[2][1]).not.toContain('DEMORANDO DEMAIS');
  });
  it('não pago: ela vê que o cliente só ouve a prévia', () => {
    expect(descreverPedido(naoPago)).toContain('NÃO PAGO (só ouve a PRÉVIA de 60 segundos)');
    expect(descreverPedido(pago)).not.toContain('PRÉVIA');
  });
  it('voz do cliente: sabe que existe e os dois preços do catálogo', async () => {
    const extras = descreverExtras();
    expect(extras).toMatch(/PRÓPRIA VOZ[\s\S]*R\$ 24,90[\s\S]*R\$ 14,90/);
    expect(problemaNaResposta('Dá sim! Fica R$ 14,90.', extras, true)).toBe('');
    expect(problemaNaResposta('Dá sim! Fica R$ 14,99.', extras, true)).toMatch(/preço/);
    const { ia } = await chamar([fala('Dá sim!')], { mensagens: ['tem como sair com a própria voz?'] });
    expect(ia.mock.calls[0][1]).toContain(extras);
    expect(descreverPedido({ ...pago, hasCustomVoiceAccess: true })).toContain('voz do cliente: LIBERADA');
  });
  it('mostra qual pedido é o bônus de qual, e o bônus que falta criar', () => {
    const pai = { ...pago, id: 'pai', honoreeName: 'Rosa', secondGenerationOrderId: 'filho', segundaGeracaoOrderId: 'filho' };
    const filho = { ...pago, id: 'filho', honoreeName: 'José', isSecondGeneration: true, parentOrderId: 'pai' };
    expect(descreverPedido(pai, [pai, filho])).toContain('a música bônus deste pedido é o pedido filho (música para José)');
    expect(descreverPedido(filho, [pai, filho])).toContain('é a MÚSICA BÔNUS do pedido pai (música para Rosa)');
    expect(descreverPedido({ ...pago, segundaGeracaoDisponivel: true })).toContain('AINDA NÃO USADO');
    expect(descreverPedido(naoPago)).not.toContain('bônus');
  });
  it('gravando: não manda a música antiga no lugar da nova', async () => {
    const gravando = { ...pago, gerandoNovaVersao: true, sunoRequestedAt: new Date().toISOString() };
    const { r, ia } = await chamar([{ ...fala('Te mando!'), acao: { nome: 'mandar_musicas', args: {} } }, fala('Está gravando, uns 5 minutinhos.')], { pedidos: [gravando] });
    expect(r.acao).toBe('');
    expect(ia.mock.calls[1][1]).toContain('iria a ANTIGA');
  });
  it('estourou o limite: a IA recebe a regra para explicar', async () => {
    daPessoa.pedidos = [gerou(5)];
    const { ia } = await chamar([ag('propor_ajuste', ritmo), fala('Suas gravações de graça acabaram.')]);
    expect(ia.mock.calls[1][1]).toContain('LIMITE');
  });
});
