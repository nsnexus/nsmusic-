// Contas de tempo e formatação de datas da Retrospectiva (src/app/retrospectiva/page.jsx).
// Ficam aqui, fora do componente, para ter teste (tests/unit/retrospectivaTempo.test.js).
//
// Datas chegam como 'AAAA-MM-DD' (input type="date" do editor) e são lidas no fuso do aparelho de
// quem abre o link — é o "desde aquele dia" de quem está vendo, não um instante UTC.

const MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_EXTENSO = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function lerData(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Anos, meses e dias de calendário desde a data (para "5 anos, 8 meses e 23 dias").
export function diffDesde(dataInicio, agora = new Date()) {
  const inicio = lerData(dataInicio);
  if (!inicio || agora < inicio) return null;

  let anos = agora.getFullYear() - inicio.getFullYear();
  let meses = agora.getMonth() - inicio.getMonth();
  let dias = agora.getDate() - inicio.getDate();

  if (dias < 0) {
    meses -= 1;
    dias += new Date(agora.getFullYear(), agora.getMonth(), 0).getDate();
  }
  if (meses < 0) {
    anos -= 1;
    meses += 12;
  }
  return { anos, meses, dias };
}

// Tempo decorrido de verdade (dias totais + horas/min/seg corridos) para o relógio ao vivo.
export function tempoDecorrido(dataInicio, agora = new Date()) {
  const vazio = { totalDias: 0, horas: 0, minutos: 0, segundos: 0, minutosTotais: 0 };
  const inicio = lerData(dataInicio);
  if (!inicio) return vazio;
  const ms = agora.getTime() - inicio.getTime();
  if (ms < 0) return vazio;
  const s = Math.floor(ms / 1000);
  return {
    totalDias: Math.floor(s / 86400),
    horas: Math.floor((s % 86400) / 3600),
    minutos: Math.floor((s % 3600) / 60),
    segundos: s % 60,
    minutosTotais: Math.floor(s / 60),
  };
}

function plural(n, um, varios) {
  return `${n} ${n === 1 ? um : varios}`;
}

// "5 anos, 8 meses e 23 dias" — omite as partes zeradas ("8 meses e 1 dia", "23 dias").
export function frasePeriodo(diff) {
  if (!diff) return '';
  const partes = [];
  if (diff.anos > 0) partes.push(plural(diff.anos, 'ano', 'anos'));
  if (diff.meses > 0) partes.push(plural(diff.meses, 'mês', 'meses'));
  if (diff.dias > 0 || partes.length === 0) partes.push(plural(diff.dias, 'dia', 'dias'));
  if (partes.length === 1) return partes[0];
  return `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

// Legenda em caps ("MAR 2021").
export function formatarMesAno(iso) {
  if (!iso) return '';
  const [ano, mes] = String(iso).split('-');
  const i = Number(mes) - 1;
  if (!ano || !MESES_ABREV[i]) return '';
  return `${MESES_ABREV[i]} ${ano}`.toUpperCase();
}

// "14 de março de 2021".
export function formatarDataExtenso(iso) {
  if (!iso) return '';
  const [ano, mes, dia] = String(iso).split('-');
  const i = Number(mes) - 1;
  if (!ano || !dia || !MESES_EXTENSO[i]) return '';
  return `${Number(dia)} de ${MESES_EXTENSO[i]} de ${ano}`;
}

// Momentos da linha do tempo em ordem cronológica (os sem data vão para o fim, na ordem em que o
// cliente escreveu). O editor não obriga a ordem, e a página diz "na ordem em que aconteceu".
export function ordenarMomentos(momentos) {
  if (!Array.isArray(momentos)) return [];
  return momentos
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => m && (m.titulo || m.texto || m.fotoUrl || m.data))
    .sort((a, b) => {
      const da = a.m.data || '';
      const db = b.m.data || '';
      if (da && db && da !== db) return da < db ? -1 : 1;
      if (da && !db) return -1;
      if (!da && db) return 1;
      return a.i - b.i;
    })
    .map(({ m }) => m);
}
