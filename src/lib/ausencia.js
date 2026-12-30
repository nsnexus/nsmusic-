// "Não tem atendente agora" (pedido do dono, 29/12/2026): enquanto ele dorme ou está fora, a atendente
// não promete "já já te mando". Diz que no momento não há atendente disponível, SEM falar horário, e
// ensina o cliente a baixar sozinho, saindo do navegador do WhatsApp pelos três pontinhos.
//
// Duas entradas: o horário fixo (toda noite) e o botão do painel, que vale por cima dele.
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export const VALIDADE_MANUAL_MS = 12 * 60 * 60 * 1000;
export const AUSENCIA_PADRAO = { ligado: true, inicio: '23:00', fim: '08:00', manual: null };

export function normalizarAusencia(v) {
  const a = v && typeof v === 'object' ? v : {};
  const manual = a.manual && ['fora', 'aqui'].includes(a.manual.estado) && Number.isFinite(Date.parse(a.manual.ate))
    ? { estado: a.manual.estado, ate: String(a.manual.ate) } : null;
  return {
    ligado: a.ligado !== false,
    inicio: HORA.test(a.inicio) ? a.inicio : AUSENCIA_PADRAO.inicio,
    fim: HORA.test(a.fim) ? a.fim : AUSENCIA_PADRAO.fim,
    manual,
  };
}

const horaLocal = (agora) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(agora));

export function foraDoHorario(v, agora = Date.now()) {
  const { ligado, inicio, fim } = normalizarAusencia(v);
  if (!ligado || inicio === fim) return false;
  const h = horaLocal(agora);
  return inicio < fim ? h >= inicio && h < fim : h >= inicio || h < fim;
}

/** Ninguém da equipe para atender agora? */
export function semAtendente(v, agora = Date.now()) {
  const { manual } = normalizarAusencia(v);
  if (manual && Date.parse(manual.ate) > agora) return manual.estado === 'fora';
  return foraDoHorario(v, agora);
}

/** Botão do painel. Igual ao que o horário já diz: não guarda nada e o horário volta a mandar. */
export function marcarManual(v, fora, agora = Date.now()) {
  const a = normalizarAusencia(v);
  const manual = fora === foraDoHorario(a, agora) ? null
    : { estado: fora ? 'fora' : 'aqui', ate: new Date(agora + VALIDADE_MANUAL_MS).toISOString() };
  return { ...a, manual };
}

const TEM_AVISO = /(atendente|equipe|ningu[ée]m)[^.!?\n]{0,60}(dispon[íi]ve(l|is)|no momento|agora)|(no momento|agora)[^.!?\n]{0,60}(atendente|equipe|ningu[ée]m)/i;
const PROMETE_HORA = /j[áa] j[áa]|instant(e|inho)|daqui a pouco|(em|uns|alguns) minut|rapidinho|amanh[ãa]|de manh[ãa]|[àa]s \d{1,2}|\d{1,2} ?(h\b|horas?\b|:\d{2})/i;

/** O que ela escreveu serve para quando não há ninguém? `link`: tem música para o cliente baixar já. */
export function serveSemAtendente(texto, link = '') {
  const t = String(texto || '').replace(/https?:\/\/\S+/g, '');
  if (!TEM_AVISO.test(t) || PROMETE_HORA.test(t)) return false;
  return !link || (String(texto).includes(link) && /pontinhos/i.test(t));
}

export function textoSemAtendente(link = '') {
  if (!link) {
    return 'No momento a gente não tem nenhum atendente disponível. 🙏 Já deixei anotado o que você precisa e, assim que tiver alguém, te respondem por aqui mesmo.';
  }
  return `No momento a gente não tem nenhum atendente disponível, mas já deixei seu pedido anotado: assim que tiver alguém, suas músicas vão por aqui. 🙏\n\nSe quiser baixar agora, dá certo assim:\n1. Abre este link: ${link}\n2. Toca nos *três pontinhos* no canto de cima da tela\n3. Escolhe *Abrir no navegador* (ou *Abrir no Chrome*)\n4. Lá, toca em *Baixar MP3*\n\nPrecisa sair do WhatsApp porque aqui dentro ele bloqueia o download. Se travar em algum passo, me fala!`;
}

/** Bloco que a atendente recebe junto com os dados. */
export function instrucaoSemAtendente(naFila) {
  return `SEM ATENDENTE NO MOMENTO (vale mais que qualquer regra acima): não há NENHUMA pessoa da equipe disponível agora.
- Continue resolvendo sozinha tudo que as suas ações resolvem (ajuste, pagamento, versão, dúvidas).
- Com mandar_musicas ou chamar_equipe, diga com carinho que no momento não temos nenhum atendente disponível e que, assim que tiver, a pessoa manda as músicas ou responde por aqui.
- NUNCA diga horário, "amanhã", "já já", "em instantes" nem quanto tempo falta.
- Com mandar_musicas, ou se a pessoa não consegue baixar: ensine a baixar agora. Abrir o link da página do pedido, tocar nos três pontinhos no canto de cima da tela, escolher "Abrir no navegador" (ou "Abrir no Chrome") e lá tocar em "Baixar MP3". Aqui dentro o WhatsApp bloqueia o download. Neste assunto pode usar até 6 frases curtas. Se ela travar, ajude passo a passo.
- Pedido não pago não tem download: siga as regras da prévia.${naFila ? `
- O caso dela JÁ ESTÁ ANOTADO para a equipe. Não use mandar_musicas nem chamar_equipe de novo para a mesma coisa: tranquilize e ajude no que der.
- "Obrigado" de quem ainda espera a equipe NÃO é fim: responda curtinho, sem despedida. Só use despedida se ela disser que conseguiu.` : ''}`;
}
