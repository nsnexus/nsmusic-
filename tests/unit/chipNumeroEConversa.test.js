import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let banco = {};
vi.mock('@/lib/supabase-edge.js', () => ({
  getSupabaseEdge: () => ({
    from: () => ({
      select: () => ({
        eq: (_c, chave) => ({ maybeSingle: async () => ({ data: banco[chave] ? { valor: banco[chave] } : null }) }),
        in: async () => ({ data: [] }),
      }),
      upsert: async (l) => { banco[l.chave] = l.valor; return { error: null }; },
    }),
  }),
}));

const { responderPeloChip, enviarPelaFrota, gravarVinculo, registrarClienteEscreveu, linkDeAtendimento, semOAdm, anotarNumero, conversaAbertaNoChip, chaveCliente } = await import('@/lib/frotaWhatsapp');
const { getSupabaseEdge } = await import('@/lib/supabase-edge.js');
const { invalidarCacheConfigSite } = await import('@/lib/configSite');

const evoBase = { baseUrl: 'https://evo.teste', token: 't' };
const env = { EVOLUTION_API_URL: 'https://evo.teste', EVOLUTION_API_KEY: 't', EVOLUTION_API_TOKEN: 't', EVOLUTION_INSTANCE_NAME: 'x' };
const TEL = '5511988887777';
let enviados = [];

beforeEach(() => {
  enviados = [];
  invalidarCacheConfigSite();
  banco = { whatsapp_frota: { chips: [{ id: 'aaaa', numero: '559484406479' }, { id: 'bbbb', numero: '5511922223333' }] } };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = String(url);
    let json = {};
    if (u.includes('connectionState')) json = { instance: { state: 'open' } };
    else if (u.includes('fetchInstances')) json = [{ ownerJid: `${u.includes('aaaa') ? '5594911112222:7' : '5511922223333'}@s.whatsapp.net` }];
    else if (u.includes('sendText')) { enviados.push(u); json = { key: { id: 'm1' } }; }
    return new Response(JSON.stringify(json), { status: 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('chip só responde na conversa que o cliente abriu', () => {
  it('só ter recebido o link do chip (vínculo) não autoriza mandar', async () => {
    await gravarVinculo(getSupabaseEdge(), TEL, 'bbbb');
    expect((await responderPeloChip({}, TEL, 'ajuste pago', { evoBase })).success).toBe(false);
    expect(enviados).toHaveLength(0);
  });

  it('cliente que escreveu recebe pelo mesmo chip', async () => {
    await registrarClienteEscreveu(getSupabaseEdge(), TEL, 'bbbb');
    expect(await responderPeloChip({}, TEL, 'oi', { evoBase })).toMatchObject({ success: true, chipId: 'bbbb' });
  });

  it('novo link para outro chip não apaga a conversa nem muda de onde sai a resposta', async () => {
    await registrarClienteEscreveu(getSupabaseEdge(), TEL, 'aaaa');
    await gravarVinculo(getSupabaseEdge(), TEL, 'bbbb');
    expect(banco[chaveCliente(TEL)]).toMatchObject({ chipId: 'bbbb', escreveuChipId: 'aaaa' });
    expect(await enviarPelaFrota({}, TEL, 'oi', { evoBase })).toMatchObject({ success: true, chipId: 'aaaa' });
  });

  it('chip em que ele escreveu saiu: não puxa conversa por outro', async () => {
    await registrarClienteEscreveu(getSupabaseEdge(), TEL, 'aaaa');
    banco.whatsapp_frota.chips[0].ligado = false;
    expect(await enviarPelaFrota({}, TEL, 'oi', { evoBase })).toMatchObject({ success: false, soResponde: true });
    expect(enviados).toHaveLength(0);
  });
});

describe('número ADM só sem nenhum chip', () => {
  const adm = { id: 'aaaa', numero: '559484406479' };
  const outro = { id: 'bbbb', numero: '5511922223333' };
  it('sai do rodízio enquanto houver outro chip', () => {
    expect(semOAdm([adm, outro], '5594984406479')).toEqual([outro]);
    expect(semOAdm([adm], '5594984406479')).toEqual([adm]);
    expect(semOAdm([], '5594984406479')).toEqual([]);
  });
  it('link do suporte nunca cai no ADM com outro chip conectado, nem para quem era dele', async () => {
    banco.site = { whatsappSuporte: '5594911112222' };
    await registrarClienteEscreveu(getSupabaseEdge(), TEL, 'aaaa');
    for (let i = 0; i < 4; i += 1) expect(await linkDeAtendimento(env, { telefone: i ? '' : TEL })).toBe('https://wa.me/5511922223333');
  });
  it('dois chips comuns: divide entre eles', async () => {
    const links = new Set();
    for (let i = 0; i < 4; i += 1) links.add(await linkDeAtendimento(env));
    expect(links.size).toBe(2);
  });
});

describe('número do chip', () => {
  it('QR lido com outro número: troca o cadastro e invalida as conversas do número antigo', () => {
    const chip = { id: 'aaaa', numero: '559484406479' };
    const antes = { chipId: 'aaaa', clienteEscreveuEm: new Date(Date.now() - 60000).toISOString() };
    expect(conversaAbertaNoChip(antes, chip)).toBe(true);
    expect(anotarNumero(chip, '5594984406479')).toBe(false);
    expect(anotarNumero(chip, '')).toBe(false);
    expect(anotarNumero(chip, '5594911112222')).toBe(true);
    expect(conversaAbertaNoChip(antes, chip)).toBe(false);
  });

  it('o link de atendimento usa o número conectado de verdade, não o antigo', async () => {
    banco.whatsapp_frota.chips = [{ id: 'aaaa', numero: '559484406479' }];
    expect(await linkDeAtendimento(env, { texto: 'oi' })).toContain('wa.me/5594911112222?');
    expect(banco.whatsapp_frota.chips[0].numero).toBe('5594911112222');
  });
});
