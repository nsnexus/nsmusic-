import { describe, it, expect } from 'vitest';
import { buildSunoPayload } from '@/lib/sunoPayload';

// M-12 no AUDIT_REPORT.md: o botão "Tentar Novamente" montava o payload de um jeito diferente do
// ponto de geração inicial, perdendo musicMood e voiceType. Ambos os pontos agora usam esta função.

describe('buildSunoPayload', () => {
  it('usa lyrics como prompt quando disponível', () => {
    const payload = buildSunoPayload({ lyrics: 'Letra pronta', story: 'História bruta' });
    expect(payload.prompt).toBe('Letra pronta');
  });

  it('cai para story quando não há lyrics ainda', () => {
    const payload = buildSunoPayload({ lyrics: '', story: 'História bruta' });
    expect(payload.prompt).toBe('História bruta');
  });

  // As tags deixaram de ser o rótulo cru em português ("Sertanejo Alegre voice masculina") e passaram
  // a descrever instrumentação/andamento em inglês, que é o que a Suno de fato interpreta bem
  // (reescrita de 03/09/2026 — o arranjo saía genérico com os rótulos soltos).
  it('traduz o estilo em instrumentação, não no rótulo cru da tela', () => {
    const payload = buildSunoPayload({
      lyrics: 'x',
      musicStyle: 'Sertanejo',
      musicMood: 'Alegre',
      voiceType: 'masculina',
    });
    expect(payload.tags).toContain('viola caipira');
    expect(payload.tags).toContain('uplifting');
    expect(payload.tags).toContain('male lead vocal');
    expect(payload.tags).not.toContain('Sertanejo');
  });

  it('traduz Sertanejo Universitário e Sertanejo Raiz com instrumentações específicas', () => {
    const payloadUni = buildSunoPayload({ lyrics: 'x', musicStyle: 'Sertanejo Universitário', musicMood: 'Alegre' });
    expect(payloadUni.tags).toContain('sertanejo universitário');
    expect(payloadUni.tags).toContain('modern brazilian country');

    const payloadRaiz = buildSunoPayload({ lyrics: 'x', musicStyle: 'Sertanejo Raiz', musicMood: 'Emocionante' });
    expect(payloadRaiz.tags).toContain('sertanejo raiz');
    expect(payloadRaiz.tags).toContain('modão caipira');
    expect(payloadRaiz.tags).toContain('viola caipira');
  });

  it('traduz K-Pop com instrumentações e sintetizadores característicos', () => {
    const payload = buildSunoPayload({ lyrics: 'x', musicStyle: 'K-Pop', musicMood: 'Energética' });
    expect(payload.tags).toContain('k-pop');
    expect(payload.tags).toContain('bright synths');
    expect(payload.tags).toContain('energetic');
  });

  it('traduz Flash Back com sintetizadores e groove retro característicos', () => {
    const payload = buildSunoPayload({ lyrics: 'x', musicStyle: 'Flash Back', musicMood: 'Nostálgica' });
    expect(payload.tags).toContain('flashback');
    expect(payload.tags).toContain('disco funk groove');
    expect(payload.tags).toContain('nostalgic');
  });

  it('descreve dueto com vozes alternadas para voiceType dueto', () => {
    const payload = buildSunoPayload({
      lyrics: 'x',
      musicStyle: 'Pop',
      musicMood: 'Romântica',
      voiceType: 'dueto',
    });
    expect(payload.tags).toContain('duet male and female vocalists');
    expect(payload.tags).toContain('alternating verses');
  });

  // Estilo digitado à mão (agente do WhatsApp aceita texto livre) não está no catálogo — precisa
  // passar adiante como veio, em vez de sumir e deixar a Suno sem nenhuma direção de estilo.
  it('preserva estilo fora do catálogo em vez de descartar', () => {
    const payload = buildSunoPayload({ lyrics: 'x', musicStyle: 'pisadinha do vaqueiro' });
    expect(payload.tags).toContain('pisadinha do vaqueiro');
  });

  // A Suno recusa a geração inteira quando o prompt tem termo que o filtro dela lê como nome de
  // artista. Aconteceu de verdade com \"skank\" no reggae (termo técnico da batida no contratempo,
  // mas também nome de banda brasileira): 21/09/2026, reggae parou de gerar. Se alguém reintroduzir
  // a palavra por achar que descreve melhor, este teste avisa antes de chegar no cliente.
  it('não usa termos que o filtro da Suno confunde com nome de artista', () => {
    const bloqueados = ['skank'];
    const estilos = [
      'Romântica', 'Sertanejo', 'Pop', 'Rock', 'MPB / Bossa Nova', 'Gospel / Adoração',
      'Samba / Pagode', 'Folk Acústico', 'Forró / Baião', 'Trap / Rap', 'Reggae', 'Lo-Fi Chill',
      'Funk', 'Eletrônica', 'Piseiro', 'Axé', 'Jazz / Blues', 'Infantil',
    ];
    estilos.push('Sertanejo Universitário', 'Sertanejo Raiz', 'K-Pop', 'Pagode Anos 90', 'Trap Acústico', 'Indie Pop', 'R&B / Soul');
    for (const estilo of estilos) {
      const tags = buildSunoPayload({ lyrics: 'x', musicStyle: estilo }).tags.toLowerCase();
      for (const termo of bloqueados) {
        expect(tags).not.toContain(termo);
      }
    }
  });

  // O reggae precisa continuar descrevendo a batida no contratempo, só que sem a palavra proibida —
  // senão a correção vira \"reggae genérico\", que era a reclamação original sobre os prompts.
  it('mantém a levada característica do reggae', () => {
    const tags = buildSunoPayload({ lyrics: 'x', musicStyle: 'Reggae' }).tags;
    expect(tags).toContain('offbeat');
    expect(tags).toContain('one drop');
  });

  it('não quebra com campos ausentes', () => {
    const payload = buildSunoPayload({});
    expect(payload.prompt).toBe('');
    expect(typeof payload.tags).toBe('string');
  });
});

describe('Carimbó', () => {
  it('vira descrição musical em inglês (sem nome de artista) no estilo enviado à Suno', async () => {
    const { buildSunoPayload } = await import('@/lib/sunoPayload');
    const p = buildSunoPayload({ musicStyle: 'Carimbó', mood: 'Alegre', voiceGender: 'feminina', lyrics: 'letra' });
    expect(JSON.stringify(p)).toMatch(/carimbó, amazonian folk rhythm from pará/);
  });
});

describe('estiloDoCatalogo', () => {
  it('acha o estilo do catálogo sem ligar para maiúscula, acento ou o nome composto', async () => {
    const { estiloDoCatalogo } = await import('../../src/lib/sunoPayload.js');
    expect(estiloDoCatalogo('reggae')).toBe('Reggae');
    expect(estiloDoCatalogo('pagode')).toBe('Samba / Pagode');
    expect(estiloDoCatalogo('forro')).toBe('Forró / Baião');
    expect(estiloDoCatalogo('carimbo')).toBe('Carimbó');
    expect(estiloDoCatalogo('Sertanejo')).toBe('Sertanejo');
    expect(estiloDoCatalogo('brega funk')).toBe('brega funk');
  });
});
