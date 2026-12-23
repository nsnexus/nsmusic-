// O cliente escreve em pedaços ("Não tem luciana" + "Lidiana") e o app do celular manda cada pedaço
// num pedido separado, ao mesmo tempo. Sem isto, cada um ganhava uma resposta (print de 23/12/2026).
//
// Cada mensagem grava UMA linha e espera; só a última da leva responde, com o texto de todas.
// Se chegar outra enquanto a resposta está sendo escrita, `chegouOutra()` avisa: esta resposta é
// descartada e a mensagem mais nova responde pelas duas. As linhas só são apagadas em `concluir()`.

const PREFIXO = 'autoresponder_rajada_';
export const ESPERA_MS = 6000;
const VALIDADE_MS = 2 * 60 * 1000;
// Quem não para de escrever também precisa de resposta: depois disso, responde de qualquer jeito.
const LIMITE_LEVA_MS = 25 * 1000;

const dormir = (ms) => new Promise((r) => { setTimeout(r, ms); });

const semLeva = (texto) => ({ textos: [texto], chegouOutra: async () => false, concluir: async () => {} });

/** @returns {Promise<null | {textos: string[], chegouOutra: () => Promise<boolean>, concluir: () => Promise<void>}>} */
export async function abrirLeva(supabase, conversa, texto, { espera = ESPERA_MS, aguardar = dormir } = {}) {
  if (!supabase) return semLeva(texto);
  const base = `${PREFIXO}${conversa}|`;
  const minha = `${base}${String(Date.now()).padStart(15, '0')}_${Math.random().toString(36).slice(2, 8)}`;
  const em = new Date().toISOString();
  // Faixa exata do prefixo: `like` trataria % e _ do nome do contato como curinga.
  const listar = async () => {
    const { data, error } = await supabase.from('config').select('chave, valor').gte('updated_at', new Date(Date.now() - VALIDADE_MS).toISOString()).like('chave', `${PREFIXO}%`);
    if (error) throw new Error(error.message || 'consulta recusada');
    return (data || []).filter((l) => String(l.chave).startsWith(base)).sort((a, b) => (a.chave < b.chave ? -1 : 1));
  };

  try {
    const { error } = await supabase.from('config').insert({ chave: minha, valor: { texto, em }, updated_at: em });
    if (error) throw new Error(error.message || 'insert recusado');
  } catch (e) {
    console.warn('[rajada] Não deu para anotar a mensagem:', e?.message);
    return semLeva(texto);
  }

  await aguardar(espera);

  let linhas;
  try {
    linhas = await listar();
  } catch (e) {
    console.warn('[rajada] Não deu para juntar as mensagens:', e?.message);
    return semLeva(texto);
  }
  if (linhas.some((l) => l.chave > minha)) return null;

  const minhas = linhas.length ? linhas : [{ chave: minha, valor: { texto, em } }];
  const inicio = Date.parse(minhas[0].valor?.em || em);
  const textos = minhas.map((l) => String(l.valor?.texto || '').trim())
    .filter((t, i, todos) => t && t !== todos[i - 1]);

  return {
    textos: textos.length ? textos : [texto],
    chegouOutra: async () => {
      if (Date.now() - inicio > LIMITE_LEVA_MS) return false;
      try {
        return (await listar()).some((l) => l.chave > minha);
      } catch {
        return false;
      }
    },
    concluir: async () => {
      try {
        await supabase.from('config').delete().in('chave', minhas.map((l) => l.chave));
      } catch (e) {
        console.warn('[rajada] Não deu para limpar a leva:', e?.message);
      }
    },
  };
}
