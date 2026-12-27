// Quais Pix o cron confere na Efí em cada passada. Conferir sempre os "primeiros da fila" deixava o
// resto sem conferência nenhuma: em 22/12/2026 os Pix de ajuste não pagos passaram à frente e podiam
// ocupar todas as vagas. Aqui cada grupo tem vaga garantida e o fim da fila anda em rodízio.
export const VAGAS = { novos: 20, ajustes: 8, rodizio: 17 };
const PASSADA_MS = 5 * 60 * 1000;

function rodizio(lista, vagas, passada) {
  if (lista.length <= vagas) return lista;
  const inicio = (passada * vagas) % lista.length;
  return [...lista.slice(inicio), ...lista.slice(0, inicio)].slice(0, vagas);
}

/** @param {Array<{txid: string, copiou?: boolean, ajuste?: boolean}>} candidatos do mais novo ao mais antigo */
export function escolherParaConferir(candidatos, agora = Date.now()) {
  const passada = Math.floor(agora / PASSADA_MS);
  // Quem copiou o Pix tem muito mais chance de ter pago (ordem estável: continua por data).
  const normais = candidatos.filter((c) => !c.ajuste).sort((a, b) => Number(Boolean(b.copiou)) - Number(Boolean(a.copiou)));
  const ajustes = candidatos.filter((c) => c.ajuste);
  return [
    ...normais.slice(0, VAGAS.novos),
    ...rodizio(ajustes, VAGAS.ajustes, passada),
    ...rodizio(normais.slice(VAGAS.novos), VAGAS.rodizio, passada),
  ];
}
