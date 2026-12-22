import { describe, it, expect } from 'vitest';
import { apagarAudiosDoPedido, varrerArmazenamento, donoDoArquivo, pedidoProtegido } from '@/lib/limpezaR2';
import { bancoPedidos, pedido, bucketFake } from './_bancoPedidos.js';

const agora = Date.parse('2026-12-21T12:00:00Z');
const VELHO = '2026-11-01T00:00:00Z';

describe('apagarAudiosDoPedido', () => {
  it('apaga só a pasta do pedido e recusa id perigoso', async () => {
    const b = bucketFake(['audios/pedidoA1/x-v1.mp3', 'audios/pedidoA1/x-v2.mp3', 'audios/pedidoB2/y-v1.mp3']);
    expect(await apagarAudiosDoPedido(b, 'pedidoA1')).toEqual({ arquivos: 2, bytes: 2000 });
    expect(await apagarAudiosDoPedido(b, '../audios')).toEqual({ arquivos: 0, bytes: 0 });
    expect(await apagarAudiosDoPedido(b, '')).toEqual({ arquivos: 0, bytes: 0 });
    expect([...b.store.keys()]).toEqual(['audios/pedidoB2/y-v1.mp3']);
  });
});

describe('donoDoArquivo', () => {
  it.each([
    ['audios/F94uAfFiMsIWqVWKguea/x-v1.mp3', 'F94uAfFiMsIWqVWKguea', 'audio'],
    ['videos/F94uAfFiMsIWqVWKguea/video_1766300000000.mp4', 'F94uAfFiMsIWqVWKguea', 'video'],
    ['videos/F94uAfFiMsIWqVWKguea-1766300000000.mp4', 'F94uAfFiMsIWqVWKguea', 'video'],
    ['videos/karaoke_F94uAf-iMsIWqVWKguea-1766300000000.mp4', 'F94uAf-iMsIWqVWKguea', 'video'],
    ['videos/karaoke_F94uAfFiMsIWqVWKguea_com_voz-1766300000000.mp4', 'F94uAfFiMsIWqVWKguea', 'video'],
    ['playback/F94uAfFiMsIWqVWKguea-1766300000000.mp3', 'F94uAfFiMsIWqVWKguea', 'audio'],
    ['playbacks/F94uAfFiMsIWqVWKguea/p.mp3', 'F94uAfFiMsIWqVWKguea', 'audio'],
  ])('%s', (key, id, tipo) => expect(donoDoArquivo(key)).toEqual({ id, tipo }));
  it.each(['voice/a/b.wav', 'remix/task123456/versao-1.mp3', 'photos/F94uAfFiMsIWqVWKguea/1.jpg', 'videos/solto.mp4'])('%s nunca é reconhecido', (k) => expect(donoDoArquivo(k)).toBeNull());
});

describe('varrerArmazenamento', () => {
  const chaves = [
    'audios/orfao0001/a.mp3', 'videos/orfao0001-1766300000000.mp4', 'audios/naopago01/a.mp3', 'audios/novo00001/a.mp3',
    'audios/pago00001/a.mp3', 'videos/pago00001-1766300000000.mp4', 'audios/bonus0001/a.mp3', 'audios/excluido1/a.mp3',
    'audios/NS-ABC-1-2026/a.mp3', 'voice/x/y.wav', 'photos/orfao0001/1.jpg',
  ];
  const banco = () => bancoPedidos({
    suno_tasks: [],
    orders: [
      pedido('naopago01', VELHO), pedido('novo00001', '2026-12-20T00:00:00Z'), pedido('pago00001', VELHO, { payment_status: 'PAGAMENTO_APROVADO', paid_at: VELHO }),
      pedido('bonus0001', VELHO, { extras: { isSecondGeneration: true } }), pedido('excluido1', VELHO, { deleted_at: VELHO }),
      pedido('xpago0001', VELHO, { order_number: 'NS-ABC-1-2026', payment_status: 'PAGO', paid_at: VELHO }),
    ],
  });

  it('análise classifica tudo e não apaga nada', async () => {
    const b = bucketFake(chaves); const db = banco();
    const r = await varrerArmazenamento(b, db, { agora });
    const n = Object.fromEntries(Object.entries(r.categorias).map(([k, v]) => [k, v.arquivos]));
    expect(n).toEqual({ orfao: 2, naoPago: 1, pagoAudio: 3, pagoVideo: 0, pagoVideoAntigo: 1, naoPagoRecente: 1, outros: 3 });
    expect(b.store.size).toBe(chaves.length);
    expect(db.tabelas.orders).toHaveLength(6);
  });

  it('faxina apaga só órfãos e não pagos antigos, página por página', async () => {
    const b = bucketFake(chaves); const db = banco();
    let cursor; let bytes = 0;
    do {
      const r = await varrerArmazenamento(b, db, { agora, dryRun: false, cursor, porPagina: 3 });
      bytes += r.apagados.bytes; cursor = r.proximoCursor;
    } while (cursor);
    expect(bytes).toBe(3000);
    expect([...b.store.keys()].sort()).toEqual(chaves.filter((k) => !/^(audios|videos)\/(orfao0001|naopago01)/.test(k)).sort());
    expect(db.tabelas.orders.map((o) => o.id)).not.toContain('naopago01');
  });

  it('arquivo sem pedido enviado há pouco tempo fica', async () => {
    const b = bucketFake(['audios/orfao0001/a.mp3'], '2026-12-20T00:00:00Z');
    await varrerArmazenamento(b, bancoPedidos({ orders: [] }), { agora, dryRun: false });
    expect(b.store.size).toBe(1);
  });

  it('banco fora do ar: para com erro e não apaga nada', async () => {
    const b = bucketFake(['audios/orfao0001/a.mp3']);
    const q = {}; for (const m of ['select', 'in']) q[m] = () => q; q.limit = async () => ({ data: null, error: { message: 'timeout' } });
    await expect(varrerArmazenamento(b, { from: () => q }, { agora, dryRun: false })).rejects.toThrow('consulta de pedidos');
    expect(b.store.size).toBe(1);
  });

  it('cliente que pagou no meio da faxina não perde pedido nem música', async () => {
    const b = bucketFake(['audios/naopago01/a.mp3']); const db = banco();
    const fromReal = db.from.bind(db); let n = 0;
    db.from = (t) => { n += 1; if (n === 2) Object.assign(db.tabelas.orders[0], { payment_status: 'PAGAMENTO_APROVADO', paid_at: '2026-12-21T11:59:00Z' }); return fromReal(t); };
    const r = await varrerArmazenamento(b, db, { agora, dryRun: false });
    expect(r.apagados.arquivos).toBe(0);
    expect(b.store.size).toBe(1);
  });
});

describe('pedidoProtegido', () => {
  it.each([{ paid_at: VELHO }, { has_karaoke_access: true }, { extras: { customVoiceAddonPaid: true } }, { x_parentOrderId: 'p' }])('%o', (m) => {
    expect(pedidoProtegido(pedido('p1', VELHO, m))).toBe(true);
  });
  it('não pago comum não é protegido', () => expect(pedidoProtegido(pedido('p1', VELHO))).toBe(false));
});
