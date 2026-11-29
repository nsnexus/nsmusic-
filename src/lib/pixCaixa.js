// Apenas pacotes principais, sem descontos de recuperação ou preços variáveis.
export const CAIXA_SKUS = ['audio_only', 'combo', 'combo_carta', 'combo_retrospectiva', 'combo_voz', 'combo_familia'];
export const CAIXA_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const CAIXA_MAX_BASE64 = 6_000_000;
export const isE2e = value => typeof value === 'string' && /^E\d{20}[A-Za-z0-9]{11}$/.test(value);
export function avaliarPixCaixa(pix, attempt, e2e, now = Date.now()) {
  if (!pix || pix.endToEndId !== e2e || !isE2e(e2e)) return 'not_found';
  const value = Number(pix.valor);
  if (!Number.isFinite(value) || Math.round(value * 100) !== Math.round(Number(attempt.amount) * 100)) return 'wrong_amount';
  const received = Date.parse(pix.horario), created = Date.parse(attempt.created_at);
  if (!Number.isFinite(received) || !Number.isFinite(created) || received < created - 60000 || received > now + 60000 || received > created + 86400000) return 'wrong_date';
  if (pix.devolucoes && (!Array.isArray(pix.devolucoes) || pix.devolucoes.length)) return 'refund';
  const ref = String(pix.txid || '').trim();
  if (ref === attempt.reference) return 'matched';
  if (!ref || ref === '***') return 'unlinked';
  return 'other_charge';
}
