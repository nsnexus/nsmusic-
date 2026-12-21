// Saúde dos chips da frota de WhatsApp (Evolution, API não oficial).
//
// A API não oficial não tem "nota de qualidade" como a API da Meta. Então estimamos pelos sinais
// que o próprio chip dá, somados por dia na tabela `config` (frota_saude_<chipId>_<AAAA-MM-DD>):
//   enviados  — avisos automáticos que o chip conseguiu mandar
//   falhas    — tentativas de envio recusadas pela Evolution/WhatsApp
//   entregues — mensagens do chip que chegaram no celular do cliente (2 tracinhos)
//   lidas     — mensagens do chip que o cliente leu
//   respostas — mensagens que clientes mandaram para o chip
//   quedas    — vezes que o chip desconectou
// e pelo motivo da última desconexão (403 = banido; 401 = sessão encerrada pelo WhatsApp).
//
// É uma ESTIMATIVA para o dono decidir trocar de chip antes de perder o número, não uma garantia.

// Mesmo dia de src/lib/frotaWhatsapp.js:diaBr (copiado para não criar importação circular).
function diaBr(agora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}

export const CAMPOS_SAUDE = ['enviados', 'falhas', 'entregues', 'lidas', 'respostas', 'quedas'];
const PREFIXO = 'frota_saude_';
const DIAS_JANELA = 7;

export function chaveSaude(chipId, dia) {
  return `${PREFIXO}${chipId}_${dia}`;
}

/** Últimos N dias (horário de Brasília), do mais recente para o mais antigo. */
export function diasDaJanela(agora = new Date(), dias = DIAS_JANELA) {
  return Array.from({ length: dias }, (_, i) => diaBr(new Date(agora.getTime() - i * 24 * 60 * 60 * 1000)));
}

/**
 * Soma um sinal no dia de hoje. Contador aproximado (ler e gravar), como o de uso diário: serve para
 * tendência, não para cobrança — não vale uma transação por mensagem.
 */
export async function somarSinal(supabase, chipId, campo, n = 1, dia = diaBr()) {
  if (!supabase || !chipId || !CAMPOS_SAUDE.includes(campo)) return;
  try {
    const chave = chaveSaude(chipId, dia);
    const { data } = await supabase.from('config').select('valor').eq('chave', chave).maybeSingle();
    const atual = data?.valor && typeof data.valor === 'object' ? data.valor : {};
    const valor = { ...atual, [campo]: (Number(atual[campo]) || 0) + n };
    await supabase.from('config').upsert({ chave, valor, updated_at: new Date().toISOString() });
  } catch (e) {
    console.warn('[saudeChip] Não deu para somar o sinal do chip:', e?.message);
  }
}

/** Totais dos últimos 7 dias por chip: { [chipId]: { enviados, falhas, ... } }. */
export async function lerSaudeDaSemana(supabase, chipIds, agora = new Date()) {
  const totais = {};
  for (const id of chipIds) totais[id] = Object.fromEntries(CAMPOS_SAUDE.map((c) => [c, 0]));
  if (!supabase || !chipIds.length) return totais;
  const chaves = chipIds.flatMap((id) => diasDaJanela(agora).map((d) => chaveSaude(id, d)));
  try {
    const { data } = await supabase.from('config').select('chave, valor').in('chave', chaves);
    for (const linha of data || []) {
      const id = String(linha.chave).slice(PREFIXO.length).split('_')[0];
      if (!totais[id]) continue;
      for (const c of CAMPOS_SAUDE) totais[id][c] += Number(linha?.valor?.[c]) || 0;
    }
  } catch (e) {
    console.warn('[saudeChip] Não deu para ler a saúde dos chips:', e?.message);
  }
  return totais;
}

/**
 * Motivo de desconexão vindo do WhatsApp (código do Baileys, repassado pela Evolution em
 * CONNECTION_UPDATE.statusReason).
 */
export function classificarQueda(statusReason) {
  const codigo = Number(statusReason);
  if (codigo === 403) return 'banido';
  if (codigo === 401) return 'deslogado';
  return 'queda';
}

/**
 * Nota de 0 a 100 e nível: 'boa' | 'atencao' | 'ruim' | 'banido'.
 * @param {{ totais?: object, estado?: string, problema?: { tipo: string } | null }} p
 */
export function calcularSaude({ totais = {}, estado = '', problema = null } = {}) {
  if (problema?.tipo === 'banido') {
    return { nota: 0, nivel: 'banido', motivos: ['O WhatsApp bloqueou este número (banido).'] };
  }
  if (problema?.tipo === 'deslogado') {
    return { nota: 10, nivel: 'ruim', motivos: ['O WhatsApp encerrou a sessão deste chip. Pode ser banimento: confira no celular do chip.'] };
  }

  const t = Object.fromEntries(CAMPOS_SAUDE.map((c) => [c, Number(totais[c]) || 0]));
  const motivos = [];
  let nota = 100;

  const tentativas = t.enviados + t.falhas;
  if (tentativas >= 5) {
    const taxaFalha = t.falhas / tentativas;
    if (taxaFalha > 0.05) {
      nota -= Math.round(taxaFalha * 70);
      motivos.push(`${Math.round(taxaFalha * 100)}% dos envios falharam na semana.`);
    }
  }

  // Só julga entrega quando o chip já manda confirmação de entrega (webhook novo ligado).
  const temConfirmacao = t.entregues + t.lidas > 0;
  if (t.enviados >= 10 && temConfirmacao) {
    const taxaEntrega = Math.min(1, Math.max(t.entregues, t.lidas) / t.enviados);
    if (taxaEntrega < 0.85) {
      nota -= Math.round((0.85 - taxaEntrega) * 120);
      motivos.push(`Só ${Math.round(taxaEntrega * 100)}% das mensagens chegaram no cliente.`);
    }
  }

  if (t.enviados >= 30 && t.respostas / t.enviados < 0.05) {
    nota -= 12;
    motivos.push('Quase ninguém responde este número (pode estar sendo marcado como spam).');
  }

  if (t.quedas > 1) {
    nota -= Math.min(30, (t.quedas - 1) * 8);
    motivos.push(`Desconectou ${t.quedas} vezes na semana.`);
  }

  if (estado && estado !== 'open') {
    nota -= 20;
    motivos.push('Está desconectado agora.');
  }

  nota = Math.max(0, Math.min(100, nota));
  const nivel = nota >= 75 ? 'boa' : nota >= 45 ? 'atencao' : 'ruim';
  if (!motivos.length && tentativas < 10) motivos.push('Ainda com poucos envios para avaliar.');
  return { nota, nivel, motivos };
}
