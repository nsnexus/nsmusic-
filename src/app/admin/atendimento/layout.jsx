// App instalável de atendimento: o manifesto e os ícones fazem o Android oferecer "Instalar app"
// (vira um app de verdade na tela inicial, abre sem a barra do navegador).
export const metadata = {
  title: 'NS Atendimento',
  manifest: '/atendimento/manifest.webmanifest',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Atendimento', statusBarStyle: 'black-translucent' },
  icons: { apple: '/atendimento/apple-touch-icon.png' },
};

export const viewport = {
  themeColor: '#0f172a',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function AtendimentoLayout({ children }) {
  return children;
}
