
// Endereços que servem uma cópia do site. Só as páginas PÚBLICAS vão para o domínio oficial (301).
// De fora, de propósito: /api (webhooks), /voz (o painel gera link direto no pages.dev), /admin,
// /entrega e demais páginas de cliente — nada do que já foi enviado por WhatsApp pode mudar.
const HOSTS_COPIA = ['www.nsmusic.ia.br', 'nsmusic.pages.dev'];
const PAGINAS_PUBLICAS = [
  '/',
  '/:pagina(criar|apoie|quanto-custa-uma-musica-personalizada|termos-de-uso|politica-de-privacidade)',
  '/:pagina(musica-[a-z0-9-]+)',
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async redirects() {
    return HOSTS_COPIA.flatMap((host) => PAGINAS_PUBLICAS.map((source) => ({
      source,
      // Sem escapar os pontos: na Cloudflare (next-on-pages) o host é comparado como texto exato, não
      // como regex. Com "\\." funcionava no next start e não redirecionava em produção.
      has: [{ type: 'host', value: host }],
      destination: `https://nsmusic.ia.br${source === '/' ? '/' : '/:pagina'}`,
      statusCode: 301,
    })));
  },
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  experimental: {
    cpus: 1,
    optimizePackageImports: ['lucide-react'],
  },
};

export default nextConfig;
