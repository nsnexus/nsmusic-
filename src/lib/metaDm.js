// Mensagens diretas (Direct do Instagram e Messenger da Página) pela Graph API.
//
// Tudo com o token DA PÁGINA (sai de `me/accounts` a cada passada e fica só em memória — ver
// facebookGraph.listarPaginas). O Direct do Instagram usa o mesmo endpoint da Página, mudando só
// `platform=instagram`. Permissões: pages_messaging (Messenger) e instagram_manage_messages (Direct).
//
// Mesma regra do instagramGraph.js: nada de token em log, erro sai pelo `explicarErroMeta`.

import { graphFetch, MetaApiError } from './instagramGraph.js';
import { isFacebookId } from './facebookGraph.js';

export const PERMISSOES_DM = {
  facebook: 'pages_messaging',
  instagram: 'instagram_manage_messages',
};

/**
 * Conversas mais recentes da caixa de entrada, cada uma com as últimas mensagens (mais nova
 * primeiro): [{ id, atualizadaEm, mensagens: [{ id, deId, deUsuario, em, texto }] }].
 */
export async function listarConversas(pageToken, pageId, plataforma, limit = 20) {
  if (!isFacebookId(pageId)) throw new MetaApiError('ID da Página inválido.', { code: 100 });
  const json = await graphFetch(`${pageId}/conversations`, {
    token: pageToken,
    params: {
      platform: plataforma === 'instagram' ? 'instagram' : 'messenger',
      fields: 'id,updated_time,messages.limit(8){id,from,created_time,message}',
      limit: Math.max(1, Math.min(50, limit)),
    },
  });
  return (json.data || []).map((c) => ({
    id: String(c.id || ''),
    atualizadaEm: c.updated_time || null,
    mensagens: (c.messages?.data || []).map((m) => ({
      id: String(m.id || ''),
      deId: m.from?.id ? String(m.from.id) : '',
      deUsuario: String(m.from?.username || m.from?.name || ''),
      em: m.created_time || null,
      texto: String(m.message || ''),
    })),
  })).filter((c) => c.id);
}

/** Responde dentro da janela de 24 h aberta pela mensagem do cliente. */
export async function enviarDm(pageToken, pageId, destinatarioId, texto) {
  if (!isFacebookId(pageId)) throw new MetaApiError('ID da Página inválido.', { code: 100 });
  if (!/^\d{5,40}$/.test(String(destinatarioId || ''))) throw new MetaApiError('Destinatário inválido.', { code: 100 });
  const json = await graphFetch(`${pageId}/messages`, {
    token: pageToken,
    method: 'POST',
    params: {
      recipient: JSON.stringify({ id: String(destinatarioId) }),
      message: JSON.stringify({ text: String(texto).slice(0, 1000) }),
      messaging_type: 'RESPONSE',
    },
  });
  return json.message_id || null;
}
