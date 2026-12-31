import { describe, it, expect } from 'vitest';
import { prioridadeDoAtendimento as prioridade, maiorPrioridade } from '@/lib/prioridadeAtendimento';

describe('prioridade dos atendimentos (31/12/2026)', () => {
  it.each([
    [{ motivo: 'Mandou o comprovante do Pix: conferir e liberar', pago: false }],
    [{ motivo: 'diz que pagou no cartão e não aparece', pago: false }],
    [{ motivo: 'Ele disse: já paguei e não liberou', pago: false }],
    [{ motivo: 'Não consegue pagar, o QR code não funciona', pago: false }],
    [{ motivo: 'O cartão foi recusado', pago: false }],
    [{ motivo: 'Precisa de uma pessoa', mensagem: 'paguei e não recebi nada', pago: true }],
    [{ motivo: 'Comprou o vídeo, pagou e não liberou', pago: true }],
    [{ motivo: 'Quer reembolso: pagou 2 vezes', pago: true }],
    [{ motivo: 'Escreveu de novo', mensagem: 'já fiz o pix' }],
  ])('alta: %o', (caso) => expect(prioridade(caso)).toBe('alta'));

  it.each([
    [{ motivo: 'Pagou o ajuste e a versão nova não saiu', pago: true }],
    [{ motivo: 'Ele disse: pedi o ajuste e não chegou', pago: true }],
    [{ motivo: 'nome sai com a pronúncia errada', pago: true }],
    [{ motivo: 'Quer mudar a letra antes de pagar', pago: false }],
    [{ motivo: 'Pediu para falar com uma pessoa', pago: true }],
    [{ motivo: 'Não consegue baixar a música', pago: true }],
    [{ motivo: '', pago: undefined }],
  ])('normal: %o', (caso) => expect(prioridade(caso)).toBe('normal'));

  it('quem já era urgente não deixa de ser', () => {
    expect(maiorPrioridade('alta', 'normal')).toBe('alta');
    expect(maiorPrioridade(undefined, 'normal')).toBe('normal');
  });
});
