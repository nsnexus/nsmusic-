// O app NS Responder (1.10+) manda a foto que o cliente enviou, tirada da notificação. A IA lê o
// comprovante e a conferência é SEMPRE no banco: a leitura serve para achar o Pix certo e para
// explicar ao cliente o que houve, nunca para liberar pedido (comprovante se falsifica em um minuto).
import { extractReceiptData } from './receiptVerification.js';
import { consultarPixPorE2e } from './efi.js';
import { pedidoDoTxid } from './pedidoDoTxid.js';
import { getOrder } from './supabaseDb.js';
import { conferirPagamento } from './agentTools.js';
import { ajustesParaConferir, conferirAjustesPendentes } from './ajustePago.js';

export const MARCA_COMPROVANTE = '[COMPROVANTE LIDO]';
export const MARCA_FOTO = '[FOTO ABERTA]';
const MAX_BASE64 = 3_000_000;
// Como a conta da empresa aparece para quem paga (dono, 25/12/2026: "o nosso é no nome de NSNEXUS").
const SOMOS_NOS = /ns\s*nexus|ns\s*music|narciso|gerencianet|\bef[ií]\b/i;

const pago = (p) => ['PAGAMENTO_APROVADO', 'PAGO'].includes(String(p?.paymentStatus || ''));
const limpo = (t) => String(t || '').replace(/[^\p{L}\p{N} .&-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const igual = (a, b) => limpo(a).toLowerCase() === limpo(b).toLowerCase();

/** `{ mime, base64 }` do app, já conferido, ou null. */
export function imagemDoApp(body) {
  const mime = String(body?.imagem?.mime || '');
  const base64 = body?.imagem?.base64;
  if (!/^image\/(jpeg|png|webp)$/.test(mime) || typeof base64 !== 'string') return null;
  if (base64.length < 200 || base64.length > MAX_BASE64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) return null;
  return { mime, base64 };
}

/** Só vale ler quando pode ser um pagamento: com tudo pago, a foto costuma ser para o vídeo. */
export const precisaLerFoto = (pedidos, esperando) => (
  esperando || !pedidos.length || pedidos.some((p) => !pago(p) || ajustesParaConferir(p).length)
);

/**
 * Lê a foto e confere no banco. Devolve o texto que a atendente recebe no lugar de "📷 Foto", ou ''
 * quando não deu para ler (aí segue o caminho de quem não abre foto).
 */
export async function lerFotoDoCliente(imagem, pedidos, env = {}, deps = {}) {
  const ler = deps.ler || extractReceiptData;
  let lido;
  try {
    lido = await ler(imagem.base64, imagem.mime, env);
  } catch (e) {
    console.warn('[comprovante] Não deu para ler a foto:', e?.openAiStatus || e?.name);
    return '';
  }
  if (!lido || (typeof lido.valor !== 'number' && !lido.e2eId && !lido.recebedor)) {
    return `${MARCA_FOTO} O cliente mandou uma foto que não parece comprovante de Pix (ou saiu cortada). Se ele falava de pagamento, peça um print do comprovante inteiro. Se é foto para o vídeo, elas são colocadas na página do pedido.`;
  }

  const diz = (t) => `${MARCA_COMPROVANTE} ${t}`;
  if (lido.agendado) return diz('É um Pix AGENDADO: o dinheiro ainda não saiu da conta dele. Explique isso com jeito e diga que o pedido libera sozinho quando o Pix for feito.');

  let falhou = false;
  // 1) O ID do Pix diz exatamente qual cobrança recebeu o dinheiro.
  if (lido.e2eId) {
    try {
      const pix = await (deps.consultarPix || consultarPixPorE2e)(lido.e2eId, env);
      if (pix && pix.devolvido > 0 && pix.devolvido >= pix.valor - 0.01) return diz('O banco achou este Pix, mas ele já foi DEVOLVIDO ao cliente. Use chamar_equipe.');
      const id = pix ? await (deps.pedidoDoTxid || pedidoDoTxid)(deps.supabase, pix.txid, env) : '';
      const dono = id ? await (deps.getOrder || getOrder)(id, env) : null;
      if (dono) {
        const c = pago(dono) ? { ok: true, estado: 'ja_estava_pago' } : await (deps.conferir || conferirPagamento)(dono, env);
        if (ajustesParaConferir(dono).length) await (deps.conferirAjustes || conferirAjustesPendentes)(dono, env);
        const dele = pedidos.some((p) => p.id === dono.id);
        if (!dele) return diz('O banco confirmou este Pix, mas ele é de um pedido feito com OUTRO número de WhatsApp. Peça para escrever do número usado na compra ou colar aqui o link da música; se não der, chamar_equipe.');
        if (c.ok && ['liberado_agora', 'ja_estava_pago'].includes(c.estado)) {
          return diz(`O banco CONFIRMOU este Pix: é do pedido ${dono.id} (música para ${limpo(dono.honoreeName) || '—'}), que está PAGO e liberado. Diga que achou o pagamento e entregue esse pedido com mandar_musicas. Se ele fala de um ajuste pago, use ver_ajuste.`);
        }
      }
      if (pix) return diz('O banco achou este Pix na nossa conta, mas não ligou a um pedido. Diga que o pagamento foi localizado e que a equipe vai terminar de liberar: use chamar_equipe.');
    } catch (e) {
      falhou = true;
      console.warn('[comprovante] Consulta do Pix falhou:', e?.efiStatus || e?.name);
    }
  }

  // 2) Sem ID legível: pergunta ao banco pelos pedidos em aberto dele.
  for (const p of pedidos.filter((x) => !pago(x)).slice(0, 2)) {
    // eslint-disable-next-line no-await-in-loop
    const c = await (deps.conferir || conferirPagamento)(p, env);
    if (!c.ok) falhou = true;
    else if (['liberado_agora', 'ja_estava_pago'].includes(c.estado)) {
      return diz(`O banco CONFIRMOU o pagamento do pedido ${p.id} (música para ${limpo(p.honoreeName) || '—'}), que acabou de ser liberado. Diga que achou o pagamento e entregue esse pedido com mandar_musicas.`);
    }
  }
  if (falhou) return diz('O banco não respondeu agora. Não diga que caiu nem que não caiu: agradeça o comprovante e use chamar_equipe.');

  // 3) O dinheiro foi para outra pessoa? Só com o nome claro: na dúvida, quem olha é a equipe.
  const quem = limpo(lido.recebedor);
  if (quem.length > 3 && !SOMOS_NOS.test(quem) && !igual(quem, lido.pagador)) {
    return diz(`No comprovante, quem RECEBEU foi "${quem}". Não é a nossa conta: a nossa aparece como NSNEXUS. O banco também não mostra o pagamento. Conte isso com gentileza, sem acusar, e pergunte se não mandou o comprovante errado. Lembre que o Pix certo está na página do pedido. Se ele insistir que pagou a gente, chamar_equipe.`);
  }
  return diz('Deu para ler, mas o banco ainda não mostra este pagamento. Agradeça, diga que a equipe vai conferir e use chamar_equipe com o motivo "mandou comprovante e o banco não mostra o Pix". Não peça o comprovante de novo.');
}
