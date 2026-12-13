// Gera o PDF da letra da música no próprio navegador (jsPDF, carregado sob demanda), no mesmo
// estilo da carta (fontes de public/fonts/carta/, papel creme, moldura dourada). Pronto para
// imprimir em A4. Os marcadores de seção da letra ([Verso 1], [Refrão]...) viram rótulos discretos.
import { textoParaPdf } from './cartaPdf';

const SECOES_EM_INGLES = {
  intro: 'Introdução',
  verse: 'Verso',
  'pre-chorus': 'Pré-Refrão',
  prechorus: 'Pré-Refrão',
  chorus: 'Refrão',
  'final chorus': 'Refrão Final',
  bridge: 'Ponte',
  outro: 'Final',
  hook: 'Refrão',
  interlude: 'Interlúdio',
};

function traduzirSecao(nome) {
  const limpo = nome.trim();
  const m = limpo.toLowerCase().match(/^([a-z -]+?)\s*(\d*)$/);
  if (m && SECOES_EM_INGLES[m[1].trim()]) return `${SECOES_EM_INGLES[m[1].trim()]}${m[2] ? ` ${m[2]}` : ''}`;
  return limpo;
}

// Quebra a letra em linhas tipadas: { tipo: 'secao' | 'verso' | 'vazio', texto }.
// Linhas vazias repetidas viram uma só; vazio no começo/fim some.
export function linhasDaLetra(letra) {
  const saida = [];
  for (const bruta of textoParaPdf(letra).split('\n')) {
    const linha = bruta.trim();
    const secao = linha.match(/^\[([^\]]{1,40})\]$/);
    if (secao) {
      if (saida.length && saida[saida.length - 1].tipo !== 'vazio') saida.push({ tipo: 'vazio', texto: '' });
      saida.push({ tipo: 'secao', texto: traduzirSecao(secao[1]) });
    } else if (!linha) {
      if (saida.length && saida[saida.length - 1].tipo === 'verso') saida.push({ tipo: 'vazio', texto: '' });
    } else {
      saida.push({ tipo: 'verso', texto: linha.replace(/\[[^\]]*\]/g, '').trim() || linha });
    }
  }
  while (saida.length && saida[saida.length - 1].tipo === 'vazio') saida.pop();
  return saida;
}

export function nomeArquivoLetra(honoree) {
  const base = textoParaPdf(honoree || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  return `letra${base ? `-${base}` : ''}.pdf`;
}

const COR = {
  papel: [255, 251, 246],
  tinta: [58, 48, 52],
  suave: [128, 112, 118],
  rosa: [196, 64, 112],
  ouro: [184, 146, 84],
};

export async function gerarLetraPdf({ letra, honoree, fontes = null }) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210; const H = 297; const M = 28;

  let fScript = 'times'; let fSerif = 'times'; let fSerifIt = 'times';
  if (fontes?.script && fontes?.serif) {
    doc.addFileToVFS('GreatVibes.ttf', fontes.script); doc.addFont('GreatVibes.ttf', 'GreatVibes', 'normal');
    doc.addFileToVFS('Lora.ttf', fontes.serif); doc.addFont('Lora.ttf', 'Lora', 'normal');
    fScript = 'GreatVibes'; fSerif = 'Lora'; fSerifIt = 'Lora';
    if (fontes.serifItalic) { doc.addFileToVFS('Lora-Italic.ttf', fontes.serifItalic); doc.addFont('Lora-Italic.ttf', 'LoraItalic', 'normal'); fSerifIt = 'LoraItalic'; }
  }
  const estiloIt = fSerifIt === 'times' ? 'italic' : 'normal';

  const fundo = () => {
    doc.setFillColor(...COR.papel); doc.rect(0, 0, W, H, 'F');
    doc.setDrawColor(...COR.ouro); doc.setLineWidth(0.5); doc.roundedRect(11, 11, W - 22, H - 22, 4, 4, 'S');
    doc.setLineWidth(0.2); doc.roundedRect(14, 14, W - 28, H - 28, 3, 3, 'S');
  };

  fundo();
  let y = 40;
  doc.setFont(fSerif, 'normal'); doc.setFontSize(8); doc.setTextColor(...COR.ouro);
  doc.setCharSpace(1.4);
  doc.text('LETRA DA MÚSICA', W / 2, y, { align: 'center' });
  doc.setCharSpace(0);
  y += 14;

  const nome = textoParaPdf(honoree);
  const titulo = nome ? `Para ${nome}` : 'Nossa música';
  doc.setFont(fScript, 'normal'); doc.setTextColor(...COR.rosa);
  let tam = 36;
  doc.setFontSize(tam);
  while (tam > 22 && doc.getTextWidth(titulo) > W - M * 2) { tam -= 2; doc.setFontSize(tam); }
  doc.text(titulo, W / 2, y, { align: 'center' });
  y += 8;
  doc.setDrawColor(...COR.ouro); doc.setLineWidth(0.3);
  doc.line(W / 2 - 25, y, W / 2 + 25, y);
  y += 14;

  const larg = W - M * 2;
  const limite = H - 34;
  const itens = linhasDaLetra(letra);

  // Reduz um pouco a letra (até 85%) para a música caber numa folha só; se nem assim couber,
  // continua na próxima página.
  const medir = (k) => {
    doc.setFont(fSerif, 'normal'); doc.setFontSize(12 * k);
    return itens.reduce((t, item) => {
      if (item.tipo === 'vazio') return t + 6.2 * k * 0.6;
      if (item.tipo === 'secao') return t + 6.2 * k * 0.95;
      return t + doc.splitTextToSize(item.texto, larg).length * 6.2 * k;
    }, 0);
  };
  let k = 1;
  while (k > 0.85 && y + medir(k) > limite) k = Math.round((k - 0.03) * 100) / 100;
  const passo = 6.2 * k;
  const fonteVerso = 12 * k;

  const novaPagina = () => { doc.addPage(); fundo(); y = 34; };

  for (const item of itens) {
    if (item.tipo === 'vazio') { y += passo * 0.6; continue; }
    if (item.tipo === 'secao') {
      if (y > limite - passo * 2) novaPagina();
      doc.setFont(fSerif, 'normal'); doc.setFontSize(7.5); doc.setTextColor(...COR.ouro);
      doc.setCharSpace(1.1);
      doc.text(item.texto.toUpperCase(), W / 2, y, { align: 'center' });
      doc.setCharSpace(0);
      y += passo * 0.95;
      continue;
    }
    doc.setFont(fSerif, 'normal'); doc.setFontSize(fonteVerso); doc.setTextColor(...COR.tinta);
    for (const linha of doc.splitTextToSize(item.texto, larg)) {
      if (y > limite) { novaPagina(); doc.setFont(fSerif, 'normal'); doc.setFontSize(fonteVerso); doc.setTextColor(...COR.tinta); }
      doc.text(linha, W / 2, y, { align: 'center' });
      y += passo;
    }
  }

  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p += 1) {
    doc.setPage(p);
    doc.setFont(fSerifIt, estiloIt); doc.setFontSize(8.5); doc.setTextColor(...COR.suave);
    const rodape = total > 1 ? `NS Music · nsmusic.ia.br · ${p}/${total}` : 'NS Music · nsmusic.ia.br';
    doc.text(rodape, W / 2, H - 20, { align: 'center' });
  }

  return doc.output('blob');
}
