// Pix confirmado na Efí, mas o banco falhou na hora de gravar (22/12/2026: banco lento, clientes pagaram
// e não liberou). Nesses casos a aprovação NÃO aconteceu: quem chamou precisa tentar de novo, e nunca
// dizer "aprovado" para a tela.
const NAO_GRAVADA = new Set(['order_not_found', 'update_failed', 'concurrent_approval_in_progress']);

export function aprovacaoNaoGravada(resultado) {
  return Boolean(resultado && !resultado.applied && NAO_GRAVADA.has(resultado.reason));
}
