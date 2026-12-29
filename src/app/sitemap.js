// sitemap.xml gerado pelo Next (App Router) — pedido 20/09/2026.
//
// Só páginas públicas e estáveis. Nada que dependa de orderId entra aqui: /entrega, /carta,
// /homenagem e afins mostram a homenagem de um cliente específico, e listá-las seria publicar o
// presente de alguém (ver o comentário em robots.js).
import { ocasioes } from '@/lib/ocasioes';
import { SITE_URL } from '@/lib/siteUrl';

export const runtime = 'edge';

const BASE = SITE_URL;

// Sem lastModified de propósito: antes toda página dizia ter mudado "agora" a cada acesso, e o
// Google passa a ignorar a data quando ela não é confiável. Melhor não informar do que informar errado.
export default function sitemap() {
  return [
    { url: `${BASE}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${BASE}/criar`, changeFrequency: 'weekly', priority: 0.9 },
    // Páginas de ocasião: é por onde a busca de cauda longa ("música para o dia das mães") chega.
    ...ocasioes.map((o) => ({
      url: `${BASE}/${o.slug}`,
      changeFrequency: 'monthly',
      priority: 0.8,
    })),
    { url: `${BASE}/quanto-custa-uma-musica-personalizada`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/apoie`, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${BASE}/termos-de-uso`, changeFrequency: 'yearly', priority: 0.2 },
    { url: `${BASE}/politica-de-privacidade`, changeFrequency: 'yearly', priority: 0.2 },
  ];
}
