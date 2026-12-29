// Pedido feito com o DDD digitado errado (29/12/2026: a Roseli fala do 42 e fez a música do Luiz com
// 44). O painel achava pelo final do número; a atendente procurava só o número exato e dizia que não
// tinha. Mesmo final com outro DDD PODE ser outra pessoa, então só vale quando um nome também bate:
//   - o de quem fez, igual ao dos pedidos já achados no número certo (entra sozinho); ou
//   - o do homenageado (ou de quem fez), dito pelo próprio cliente na conversa.

import { getSupabaseEdge } from './supabase-edge.js';
import { mapSupabaseOrderToFirestore } from './supabaseSync.js';

const DDDS = [
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49,
  51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92,
  93, 94, 95, 96, 97, 98, 99,
];
const PALAVRAS_VAZIAS = new Set(['dos', 'das', 'para', 'pra', 'com', 'meu', 'minha', 'seu', 'sua', 'uma', 'familia', 'cliente']);

/** { ddd, final } de um número brasileiro, com ou sem 55 e com ou sem o 9; null se não for. */
export function partesDoNumero(telefone) {
  let d = String(telefone || '').replace(/\D/g, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && !(d.length === 11 && d[2] === '9')) return null;
  return DDDS.includes(Number(d.slice(0, 2))) ? { ddd: d.slice(0, 2), final: d.slice(-8) } : null;
}

const palavras = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z]+/).filter((p) => p.length >= 3 && !PALAVRAS_VAZIAS.has(p));

/** As duas frases têm um nome em comum? "Roseli" e "Roseli e Luiz" → sim. */
export function nomeBate(a, b) {
  const doB = new Set(palavras(b));
  return palavras(a).some((p) => doB.has(p));
}

/** Pedidos com o mesmo final do número e OUTRO DDD. Lista exata de números: usa o índice, sem varrer. */
export async function buscarOutroDdd(telefone, env = {}) {
  const n = partesDoNumero(telefone);
  const supabase = n && getSupabaseEdge(env);
  if (!supabase) return [];
  const numeros = DDDS.filter((ddd) => String(ddd) !== n.ddd).flatMap((ddd) => [`${ddd}9${n.final}`, `${ddd}${n.final}`]);
  let relogio;
  try {
    const consulta = supabase
      .from('orders')
      .select('*')
      .in('customer_phone_digits', numeros)
      .is('deleted_at', null)
      .neq('production_status', 'RASCUNHO')
      .neq('production_status', 'CONFIG')
      .order('created_at', { ascending: false })
      .limit(10);
    const prazo = new Promise((ok) => { relogio = setTimeout(() => ok({ error: { message: 'demorou demais' } }), 4000); });
    const { data, error } = await Promise.race([consulta, prazo]);
    if (error) throw new Error(error.message);
    return (data || []).map(mapSupabaseOrderToFirestore).filter(Boolean).map((p) => ({ ...p, dddTrocado: true }));
  } catch (err) {
    console.warn('[dddTrocado] Busca por outro DDD falhou:', err?.message);
    return [];
  } finally {
    clearTimeout(relogio);
  }
}

/** Entram sozinhos na lista: quem fez tem o mesmo nome dos pedidos do número certo. */
export function daMesmaPessoa(candidatos, doNumero) {
  return candidatos.filter((c) => doNumero.some((p) => nomeBate(c.customerName, p.customerName)));
}

/** O cliente disse para quem é (ou o próprio nome): os que batem, e os outros do mesmo número junto. */
export function porNome(candidatos, nome) {
  const achados = candidatos.filter((c) => nomeBate(nome, c.honoreeName) || nomeBate(nome, c.customerName));
  const numeros = new Set(achados.map((c) => String(c.customerPhone).replace(/\D/g, '')));
  return [...achados, ...candidatos.filter((c) => !achados.includes(c) && numeros.has(String(c.customerPhone).replace(/\D/g, '')))];
}
