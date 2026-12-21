import { describe, it, expect } from 'vitest';
import {
  ordemDosChips, normalizarFrota, limiteDoChip, variantesDoNumero, chaveFila, LIMITE_AQUECENDO, telefoneCanonico, chaveCliente,
} from '@/lib/frotaWhatsapp';
import { referenciaDePedido, confirmaGravar, mensagemParaAdm } from '@/lib/atendimentoChip';
import { lerMensagemDoChip, ehMensagemAutomaticaDoWhatsApp } from '@/app/api/whatsapp/frota/webhook/[segredo]/route';
import { textoMusicaPronta, textoPagamentoAprovado } from '@/lib/avisosVariados';

const chip = (id, extra = {}) => ({ id, apelido: id, ligado: true, aquecendo: false, limiteDia: 100, ...extra });

describe('ordemDosChips', () => {
  it('cliente fica no chip dele quando ele está disponível', () => {
    const chips = [chip('aaaa'), chip('bbbb')];
    const ordem = ordemDosChips({ chips, estados: { aaaa: 'open', bbbb: 'open' }, uso: { aaaa: 90, bbbb: 0 }, vinculoChipId: 'aaaa' });
    expect(ordem.map((c) => c.id)).toEqual(['aaaa', 'bbbb']);
  });

  it('cliente novo vai para o chip que menos mandou hoje (proporcional ao teto)', () => {
    const chips = [chip('aaaa'), chip('bbbb'), chip('cccc', { limiteDia: 200 })];
    const ordem = ordemDosChips({ chips, estados: { aaaa: 'open', bbbb: 'open', cccc: 'open' }, uso: { aaaa: 50, bbbb: 10, cccc: 30 } });
    expect(ordem.map((c) => c.id)).toEqual(['bbbb', 'cccc', 'aaaa']);
  });

  it('chip desconectado, desligado ou no teto fica de fora — e o cliente passa para outro', () => {
    const chips = [chip('aaaa'), chip('bbbb', { ligado: false }), chip('cccc'), chip('dddd')];
    const ordem = ordemDosChips({
      chips,
      estados: { aaaa: 'close', bbbb: 'open', cccc: 'open', dddd: 'open' },
      uso: { cccc: 100, dddd: 3 },
      vinculoChipId: 'aaaa',
    });
    expect(ordem.map((c) => c.id)).toEqual(['dddd']);
  });

  it('frota toda fora devolve lista vazia (quem chama usa a reserva)', () => {
    expect(ordemDosChips({ chips: [chip('aaaa')], estados: { aaaa: 'erro' } })).toEqual([]);
  });

  it('chip aquecendo respeita o teto baixo', () => {
    const c = chip('aaaa', { aquecendo: true, limiteDia: 150 });
    expect(limiteDoChip(c)).toBe(LIMITE_AQUECENDO);
    expect(ordemDosChips({ chips: [c], estados: { aaaa: 'open' }, uso: { aaaa: LIMITE_AQUECENDO } })).toEqual([]);
  });
});

describe('normalizarFrota', () => {
  it('descarta chip sem id válido e limpa campos', () => {
    const f = normalizarFrota({ segredo: 'x', chips: [{ id: 'abc12345', limiteDia: '9999', apelido: '  Chip 1  ' }, { id: '../x' }] });
    expect(f.segredo).toBe('');
    expect(f.chips).toHaveLength(1);
    expect(f.chips[0]).toMatchObject({ id: 'abc12345', apelido: 'Chip 1', limiteDia: 5000, ligado: true, instanceName: 'nsmusic-chip-abc12345' });
  });
});

describe('números e chaves', () => {
  it('tenta com e sem o 9 do celular', () => {
    expect(variantesDoNumero('(94) 98126-2610')).toEqual(['5594981262610', '559481262610']);
  });
  it('telefone do pedido e do WhatsApp (sem o 9) caem na mesma chave', () => {
    expect(telefoneCanonico('94 98126-2610')).toBe('5594981262610');
    expect(telefoneCanonico('559481262610')).toBe('5594981262610');
    expect(chaveCliente('(94) 98126-2610')).toBe(chaveCliente('559481262610'));
    expect(telefoneCanonico('559433221100')).toBe('559433221100'); // fixo não ganha 9
  });
  it('chave da fila é por telefone e tipo', () => {
    expect(chaveFila('+55 94 98126-2610', 'payment')).toBe('frota_fila_5594981262610_payment');
  });
});

describe('atendimento no chip', () => {
  it('acha o código do pedido no texto do botão do site', () => {
    expect(referenciaDePedido('Oi! Quero receber minha música 🎵 (pedido NS-AB12-CD34-2026)')).toBe('NS-AB12-CD34-2026');
    expect(referenciaDePedido('Oi! Quero receber minha música 🎵 (pedido x7Kp92abQ)')).toBe('x7Kp92abQ');
    expect(referenciaDePedido('a música ficou linda')).toBe('');
  });
  it('entende o "pode gravar" depois da letra ajustada', () => {
    expect(confirmaGravar('Pode gravar!')).toBe(true);
    expect(confirmaGravar('sim')).toBe(true);
    expect(confirmaGravar('muda o refrão')).toBe(false);
  });
  it('manda o cliente para o número ADM', () => {
    expect(mensagemParaAdm('5594999990000')).toContain('https://wa.me/5594999990000');
  });
});

describe('lerMensagemDoChip', () => {
  const corpo = (key, message = { conversation: 'oi' }, event = 'messages.upsert') => ({ event, data: { key, message } });

  it('lê telefone e texto, inclusive com LID', () => {
    const m = lerMensagemDoChip(corpo({ id: 'X1', remoteJid: '123@lid', remoteJidAlt: '5594981262610@s.whatsapp.net', fromMe: false }));
    expect(m).toMatchObject({ id: 'X1', telefone: '5594981262610', texto: 'oi', fromMe: false });
  });
  it('ignora grupo, status e eventos que não são mensagem', () => {
    expect(lerMensagemDoChip(corpo({ id: '1', remoteJid: '1203@g.us' }))).toBeNull();
    expect(lerMensagemDoChip(corpo({ id: '1', remoteJid: 'status@broadcast' }))).toBeNull();
    expect(lerMensagemDoChip(corpo({ id: '1', remoteJid: '5594981262610@s.whatsapp.net' }, {}, 'connection.update'))).toBeNull();
  });
  it('marca foto sem legenda (comprovante) e mensagem do dono', () => {
    const m = lerMensagemDoChip(corpo({ id: '2', remoteJid: '5594981262610@s.whatsapp.net', fromMe: true }, { imageMessage: {} }));
    expect(m).toMatchObject({ fromMe: true, temImagem: true, texto: '' });
  });
});

describe('avisos variados', () => {
  it('sempre levam o link e variam entre clientes', () => {
    const textos = new Set();
    for (let i = 0; i < 40; i += 1) {
      const t = textoMusicaPronta({ nome: 'Ana', homenageado: 'Maria', url: 'https://x/entrega?orderId=1' });
      expect(t).toContain('https://x/entrega?orderId=1');
      textos.add(t);
    }
    expect(textos.size).toBeGreaterThan(10);
  });
  it('pagamento aprovado mantém os links de download e da página', () => {
    const t = textoPagamentoAprovado({ nome: 'Ana', homenageado: 'Maria', url: 'https://x/p', downloads: ['https://x/d1', 'https://x/d2'], temVideo: true });
    expect(t).toContain('https://x/d1');
    expect(t).toContain('https://x/d2');
    expect(t).toContain('https://x/p');
  });
});

describe('saudação automática do WhatsApp Business', () => {
  it('não conta como o dono assumindo a conversa', () => {
    expect(ehMensagemAutomaticaDoWhatsApp('🎵 Bem-vindo(a) à NSMusic!\n\nOlá! 😊 Como podemos te ajudar?\n\n✅ Digite o número da opção desejada.')).toBe(true);
    expect(ehMensagemAutomaticaDoWhatsApp('Oi, já vou te mandar a música')).toBe(false);
  });
});
