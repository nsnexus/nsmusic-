// Service worker do app de atendimento (/admin/atendimento). Existe para o Android oferecer
// "Instalar app". Não guarda nada em cache: os dados de pedido são sempre buscados ao vivo.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
