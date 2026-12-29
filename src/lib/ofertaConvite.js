// Oferta cruzada do NS Convites (convite digital animado) na página de entrega, só para pedido pago
// cuja ocasião costuma ter festa. As ocasiões são os ids de src/app/criar/wizardOptions.js.

const BASE = 'https://convites.nsnexus.com.br/?utm_source=nsmusic&utm_medium=popup_entrega&utm_campaign=';

const FESTAS = {
  Aniversário: {
    campanha: 'aniversario',
    titulo: (nome) => (nome ? `A festa de ${nome} já tem convite?` : 'A festa já tem convite?'),
    modelos: ['atelie17', 'atelie13', 'atelie15'],
  },
  'Chá Revelação': {
    campanha: 'cha_revelacao',
    titulo: () => 'O chá revelação já tem convite?',
    modelos: ['jwqm6eff', 'a4gbfbfc', 'qqc8v7kd'],
  },
  'Aniv. de Casamento': {
    campanha: 'bodas',
    titulo: () => 'Vai ter festa para celebrar as bodas?',
    modelos: ['l4ht2dtc', 'au29pc7z', 'h8z8lu2m'],
  },
};

/** Dados do pop-up de convite para este pedido, ou null se a ocasião não pede convite. */
export function conviteDoPedido(order) {
  const ocasiao = String(order?.occasion || '').trim();
  const festa = Object.hasOwn(FESTAS, ocasiao) ? FESTAS[ocasiao] : null;
  if (!festa) return null;
  const nome = String(order?.honoreeName || '').trim().split(/\s+/)[0].slice(0, 24);
  return {
    titulo: festa.titulo(nome),
    imagens: festa.modelos.map((m) => `/ofertas/convite-${m}.webp`),
    link: `${BASE}${festa.campanha}#modelos`,
  };
}
