import { describe, it, expect } from 'vitest';
import { juntarRajada, semMensagemDoSite } from '@/lib/atendimentoChip.js';
import { falouQuePagou } from '@/lib/agentSuporte.js';

// Banco em memória com o mínimo que juntarRajada usa (insert, select+like, delete+in).
function bancoFalso() {
  const linhas = new Map();
  return {
    linhas,
    from: () => ({
      insert: async ({ chave, valor }) => { linhas.set(chave, valor); return { error: null }; },
      select: () => ({
        like: async (_c, padrao) => {
          const prefixo = padrao.replace(/%$/, '');
          return { data: [...linhas.entries()].filter(([k]) => k.startsWith(prefixo)).map(([chave, valor]) => ({ chave, valor })) };
        },
      }),
      delete: () => ({ in: async (_c, chaves) => { chaves.forEach((k) => linhas.delete(k)); return { error: null }; } }),
    }),
  };
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

describe('juntarRajada', () => {
  it('duas mensagens seguidas viram uma resposta só, com o texto das duas', async () => {
    const db = bancoFalso();
    const primeira = juntarRajada(db, '5511985270000', 'Olá! Vim do chat de suporte do site. Pedido NS-AB12', { espera: 30, aguardar: esperar });
    await new Promise((r) => setTimeout(r, 5));
    const segunda = juntarRajada(db, '5511985270000', 'Já fiz o pagamento por pix', { espera: 30, aguardar: esperar });
    const [a, b] = await Promise.all([primeira, segunda]);
    expect(a).toBeNull();
    expect(b).toBe('Olá! Vim do chat de suporte do site. Pedido NS-AB12\nJá fiz o pagamento por pix');
    expect(db.linhas.size).toBe(0);
  });

  it('mensagem sozinha responde normalmente', async () => {
    expect(await juntarRajada(bancoFalso(), '5511985270000', 'oi', { espera: 0 })).toBe('oi');
  });

  it('sem banco não segura a mensagem', async () => {
    expect(await juntarRajada(null, '5511', 'oi')).toBe('oi');
  });
});

describe('semMensagemDoSite', () => {
  it('tira a mensagem pronta do botão e deixa o que o cliente escreveu', () => {
    expect(semMensagemDoSite('Olá! Vim do chat de suporte do site. Pedido NS-MXXLLD6L-7372-2026\nJá fiz o pagamento por pix')).toBe('Já fiz o pagamento por pix');
    expect(semMensagemDoSite('Olá! Vim do chat de suporte do site. Pedido NS-AB12')).toBe('');
  });
});

describe('falouQuePagou', () => {
  it.each(['Já fiz o pagamento por pix', 'paguei', 'já paguei e não liberou', 'segue o comprovante', 'fiz o pix agora', 'já tá pago'])('"%s" é pagamento', (t) => {
    expect(falouQuePagou(t)).toBe(true);
  });
  it.each(['como pago?', 'não consegui pagar', 'quero pagar', 'oi', 'quero mudar a letra'])('"%s" não é', (t) => {
    expect(falouQuePagou(t)).toBe(false);
  });
});
