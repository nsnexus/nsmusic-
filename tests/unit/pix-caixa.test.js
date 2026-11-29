import { describe, it, expect } from 'vitest';
import { avaliarPixCaixa } from '@/lib/pixCaixa';
const e2e='E00360305202611290900ABCDEFGHIJK';
const a={amount:9.99,reference:'CX12345678901234567890123',created_at:'2026-11-29T09:00:00Z'};
const pix={endToEndId:e2e,valor:'9.99',txid:a.reference,horario:'2026-11-29T09:02:00Z'};
const now=Date.parse('2026-11-29T09:03:00Z');
describe('Pix Caixa: só aprova recebimento da própria referência',()=>{
  it('vincula referência e valor corretos',()=>expect(avaliarPixCaixa(pix,a,e2e,now)).toBe('matched'));
  it('chave direta exige conferência',()=>expect(avaliarPixCaixa({...pix,txid:''},a,e2e,now)).toBe('unlinked'));
  it('não reaproveita cobrança de outro pedido',()=>expect(avaliarPixCaixa({...pix,txid:'OUTRO'},a,e2e,now)).toBe('other_charge'));
  it('recusa valor diferente',()=>expect(avaliarPixCaixa({...pix,valor:'9.98'},a,e2e,now)).toBe('wrong_amount'));
  it('recusa pagamento anterior',()=>expect(avaliarPixCaixa({...pix,horario:'2026-11-28T09:00:00Z'},a,e2e,now)).toBe('wrong_date'));
  it('aceita recebimento posterior à criação mesmo após um dia',()=>expect(avaliarPixCaixa({...pix,horario:'2026-11-30T09:02:00Z'},a,e2e,Date.parse('2026-11-30T09:03:00Z'))).toBe('matched'));
  it('recusa devolução',()=>expect(avaliarPixCaixa({...pix,devolucoes:[{status:'DEVOLVIDO'}]},a,e2e,now)).toBe('refund'));
  it('recusa E2E diferente',()=>expect(avaliarPixCaixa({...pix,endToEndId:'outro'},a,e2e,now)).toBe('not_found'));
});
