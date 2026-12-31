// Prioridade de quem espera pelo dono no app NS Responder (pedido de 31/12/2026).
//
// Alta = dinheiro parado: pagou e não liberou, mandou comprovante, não consegue pagar, quer o
// dinheiro de volta. Ajuste de música que não chegou NÃO é alta, mesmo falando em pagamento.

const DINHEIRO_DE_VOLTA = /reembols|estorn|devol\w*\s+(\S+\s+){0,2}(dinheiro|valor|pix)|cobr\w+\s+(\S+\s+){0,2}(duas|2 vezes|de novo|em dobro)|pag(uei|ou)\s+(2|duas)\s+vezes|em dobro|procon|golpe/i;
const PAGAMENTO = /comprovante|\bpix\b|\bpag(uei|ou|ar|amento|ando|a)\b|cart[ãa]o|boleto|qr ?code|copia e cola|transfer[êei]/i;
const DIZ_QUE_PAGOU = /comprovante|\bpag(uei|ou)\b|pix feito|(fiz|fez|mandei|mandou) (o |um )?pix|transferi/i;
const AJUSTE = /ajust|corre[çc]|corrig|vers[ãa]o nova|nova vers[ãa]o|pron[úu]nci|\bletra\b|\britmo\b|regrav|\bvoz\b|\b(trocar|mudar|troca|muda)\b|errad[oa]/i;
const NAO_LIBEROU = /(n[ãa]o|nada|nem)\s+(\S+\s+){0,3}(liber|caiu|confirm|aparec|cheg|receb|consta|mostra)/i;
const TRAVA = '(n[ãa]o (consig|conseg|funciona|passa|foi|vai|d[áa]|est[áa] dando|aceita|deixa)|dificuldade|\\berro\\b|recus|expir|venceu|problema)';
const MEIO = '(pag|pix|cart[ãa]o|qr)';
const DIFICULDADE = new RegExp(`${TRAVA}.{0,40}${MEIO}|\\b${MEIO}.{0,40}${TRAVA}`, 'i');

/**
 * @param {{motivo?: string, mensagem?: string, pago?: boolean}} caso `pago` do pedido em conversa
 *   (indefinido quando não se sabe).
 * @returns {'alta'|'normal'}
 */
export function prioridadeDoAtendimento({ motivo = '', mensagem = '', pago } = {}) {
  const t = `${motivo} . ${mensagem}`;
  if (DINHEIRO_DE_VOLTA.test(t)) return 'alta';
  const ajuste = AJUSTE.test(t);
  if (pago === true) {
    if (ajuste) return 'normal';
    return DIFICULDADE.test(t) || /comprovante/i.test(t) || (PAGAMENTO.test(t) && NAO_LIBEROU.test(t)) ? 'alta' : 'normal';
  }
  if (DIZ_QUE_PAGOU.test(t) || DIFICULDADE.test(t)) return 'alta';
  return PAGAMENTO.test(t) && !ajuste ? 'alta' : 'normal';
}

export const maiorPrioridade = (...ps) => (ps.includes('alta') ? 'alta' : 'normal');
