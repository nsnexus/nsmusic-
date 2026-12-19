import { describe, it, expect } from 'vitest';
import { explicarFalhaGeracao } from '@/lib/motivoFalhaGeracao';

describe('explicarFalhaGeracao', () => {
  it('traduz os dois provedores', () => {
    expect(explicarFalhaGeracao('kie_429 | salpx_402: Salpx recusou: insufficient balance'))
      .toBe('Kie: sem crédito / saldo · Salpx: sem crédito / saldo (Salpx recusou: insufficient balance)');
  });
  it('failover em andamento', () => {
    expect(explicarFalhaGeracao('kie_500 → tentando salpx')).toBe('Kie: fora do ar (erro do lado deles) · tentando Salpx…');
  });
  it('formato antigo', () => {
    expect(explicarFalhaGeracao('kie_failover_to_salpx_502')).toMatch(/Kie e a reserva falharam/);
  });
  it('texto desconhecido passa como está; vazio vira vazio', () => {
    expect(explicarFalhaGeracao('algo estranho')).toBe('algo estranho');
    expect(explicarFalhaGeracao(null)).toBe('');
  });
});

describe('falha da Kie com motivo e resultado da retentativa (19/12/2026)', () => {
  it('explica o status e mostra o motivo que a Kie deu', async () => {
    const { explicarFalhaGeracao: explicar } = await import('@/lib/motivoFalhaGeracao');
    expect(explicar('kie_status_GENERATE_AUDIO_FAILED_nova_tentativa_falhou: Song lyrics contain artist name'))
      .toBe('Kie: a Suno falhou ao gravar o áudio — a nova tentativa no outro provedor também falhou (Song lyrics contain artist name)');
    expect(explicar('kie_status_SENSITIVE_WORD_ERROR_limite_esgotado')).toContain('barrou uma palavra');
  });
});

describe('motivoDaKie / falhaJaTratadaPorOutraVia', () => {
  it('pega o errorMessage da Kie e limpa o texto', async () => {
    const { motivoDaKie } = await import('@/lib/suno');
    expect(motivoDaKie({ data: { errorMessage: 'Lyrics flagged |\n for moderation' } })).toBe('Lyrics flagged for moderation');
    expect(motivoDaKie({ code: 531, msg: 'Generation failed, credits refunded' })).toBe('Generation failed, credits refunded');
    expect(motivoDaKie({ code: 200, msg: 'success' })).toBe('');
  });
  it('não regrava falha quando outra chamada já cuidou', async () => {
    const { falhaJaTratadaPorOutraVia } = await import('@/lib/suno');
    expect(falhaJaTratadaPorOutraVia('ja_resolvido')).toBe(true);
    expect(falhaJaTratadaPorOutraVia('reservado_por_outra_chamada')).toBe(true);
    expect(falhaJaTratadaPorOutraVia('limite_esgotado')).toBe(false);
  });
});
