import { describe, it, expect } from 'vitest';
import { calcularSaude, classificarQueda, diasDaJanela, chaveSaude } from '@/lib/saudeChip';
import { lerConexaoDoChip, lerEntregas } from '@/app/api/whatsapp/frota/webhook/[segredo]/route';
import { normalizarApiOficial } from '@/lib/apiOficialConfig';

describe('saúde do chip', () => {
  it('banido e sessão encerrada vêm antes de qualquer conta', () => {
    expect(calcularSaude({ problema: { tipo: 'banido' } })).toMatchObject({ nota: 0, nivel: 'banido' });
    expect(calcularSaude({ problema: { tipo: 'deslogado' } }).nivel).toBe('ruim');
  });

  it('chip que entrega, recebe resposta e não cai é saudável', () => {
    const s = calcularSaude({ estado: 'open', totais: { enviados: 100, entregues: 97, lidas: 80, respostas: 30, falhas: 1, quedas: 0 } });
    expect(s.nivel).toBe('boa');
    expect(s.nota).toBeGreaterThanOrEqual(90);
  });

  it('muita falha, pouca entrega e quedas derrubam a nota', () => {
    const s = calcularSaude({ estado: 'open', totais: { enviados: 60, entregues: 30, respostas: 1, falhas: 30, quedas: 4 } });
    expect(s.nivel).toBe('ruim');
    expect(s.motivos.length).toBeGreaterThanOrEqual(3);
  });

  it('sem confirmação de entrega ainda, não pune a entrega', () => {
    const s = calcularSaude({ estado: 'open', totais: { enviados: 50, respostas: 10 } });
    expect(s.nivel).toBe('boa');
  });

  it('código 403 é ban, 401 é sessão encerrada, o resto é queda comum', () => {
    expect(classificarQueda(403)).toBe('banido');
    expect(classificarQueda('401')).toBe('deslogado');
    expect(classificarQueda(428)).toBe('queda');
  });

  it('janela de 7 dias e chave por dia', () => {
    const dias = diasDaJanela(new Date('2026-12-20T15:00:00Z'));
    expect(dias).toHaveLength(7);
    expect(dias[0]).toBe('2026-12-20');
    expect(dias[6]).toBe('2026-12-14');
    expect(chaveSaude('abcd1234', '2026-12-20')).toBe('frota_saude_abcd1234_2026-12-20');
  });
});

describe('webhook do chip: conexão e entregas', () => {
  it('lê queda com motivo (Evolution v2)', () => {
    expect(lerConexaoDoChip({ event: 'connection.update', data: { state: 'close', statusReason: 403 } })).toEqual({ estado: 'close', codigo: 403 });
    expect(lerConexaoDoChip({ event: 'CONNECTION_UPDATE', data: { state: 'open' } })).toEqual({ estado: 'open', codigo: null });
    expect(lerConexaoDoChip({ event: 'messages.upsert', data: {} })).toBeNull();
  });

  it('conta só confirmações das mensagens que o chip mandou', () => {
    const body = {
      event: 'messages.update',
      data: [
        { fromMe: true, status: 'DELIVERY_ACK' },
        { key: { fromMe: true }, update: { status: 4 } },
        { fromMe: false, status: 'READ' },
        { fromMe: true, status: 'SERVER_ACK' },
      ],
    };
    expect(lerEntregas(body)).toEqual({ entregues: 1, lidas: 1 });
    expect(lerEntregas({ event: 'messages.update', data: { fromMe: true, status: 'SERVER_ACK' } })).toBeNull();
  });
});

describe('interruptor da API oficial', () => {
  it('padrão é oficial desligada com reserva ligada (comportamento de 17/12)', () => {
    expect(normalizarApiOficial(null)).toMatchObject({ ativa: false, reserva: true });
    expect(normalizarApiOficial({ ativa: true, reserva: false })).toMatchObject({ ativa: true, reserva: false });
  });
});
