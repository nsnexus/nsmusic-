import { afterEach, describe, expect, it, vi } from 'vitest';
import { etapasDoFunil, lerFunilDoDia, somarFunis } from '../../src/lib/funilDia.js';
import { GET } from '../../src/app/api/widget/funil/route.js';

const banco = (r) => ({ rpc: vi.fn(async () => r) });
const dia = { geracoes: 130, musicas: 120, principais: 100, bonus: 20, ouviram: 80, pix: 40, copiaram: 30, pagas: 25 };

describe('funil do dia', () => {
  it('conversão usa só as principais, no dia de Brasília', async () => {
    const b = banco({ data: dia, error: null });
    expect(await lerFunilDoDia(b, '2026-12-27')).toMatchObject({ dia: '2026-12-27', bonus: 20, conversao: 25 });
    expect(b.rpc.mock.calls[0][1]).toEqual({ p_de: '2026-12-27T03:00:00.000Z', p_ate: '2026-12-28T03:00:00.000Z' });
  });
  it('função que falta no banco tem erro próprio', async () => {
    await expect(lerFunilDoDia(banco({ data: null, error: { message: 'PGRST202' } }), '2026-12-27')).rejects.toThrow('funil_nao_instalado');
  });
  it('soma dias e mostra a perda de cada etapa', () => {
    const s = somarFunis([dia, { ...dia, pagas: 5 }]);
    expect(s).toMatchObject({ principais: 200, pagas: 30, conversao: 15 });
    expect(etapasDoFunil(dia).map((e) => [e.perdeu, e.percPerda])).toEqual([[0, 0], [20, 20], [40, 50], [10, 25], [5, 17]]);
  });
});

describe('rota do widget', () => {
  afterEach(() => { delete process.env.WIDGET_TOKEN; });
  it('exige a chave', async () => {
    process.env.WIDGET_TOKEN = 'x'.repeat(40);
    expect((await GET(new Request('https://x/api/widget/funil'))).status).toBe(401);
  });
});
