// O que o "Salvar" da página do pedido (admin) manda ao servidor: só os campos mexidos.

// Acesso liberado → marca de "adicional pago" que as outras telas também conferem.
const PACOTES = {
  hasVideoAccess: 'videoAddonPaid',
  hasPlaybackAccess: 'playbackAddonPaid',
  hasCartaAccess: 'cartaAddonPaid',
  hasRetrospectivaAccess: 'retrospectivaAddonPaid',
  hasKaraokeAccess: 'karaokeAddonPaid',
  hasCustomVoiceAccess: 'customVoiceAddonPaid',
};
const DIRETOS = ['customerName', 'honoreeName', 'productionStatus', 'paymentStatus', 'lyrics', 'sunoPrompt'];

/**
 * @param {Set<string>} editados nomes dos campos que o admin alterou
 * @param {object} v valores atuais do formulário
 */
export function montarAlteracoes(editados, v) {
  const out = {};
  for (const c of DIRETOS) if (editados.has(c)) out[c] = v[c];
  for (const [acesso, pago] of Object.entries(PACOTES)) {
    if (editados.has(acesso)) {
      out[acesso] = Boolean(v[acesso]);
      out[pago] = Boolean(v[acesso]);
    }
  }
  if (editados.has('videoUrl')) {
    out.videoUrl = v.videoUrl;
    out.videoFile = v.videoUrl;
  }
  // As duas faixas vão juntas: audioFiles é uma lista só.
  if (editados.has('audioUrl') || editados.has('audioUrl2')) {
    out.audioUrl = v.audioUrl;
    out.audioFiles = [v.audioUrl, v.audioUrl2].filter(Boolean);
  }
  return out;
}
