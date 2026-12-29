// noindex: área do cliente (login e busca das próprias músicas). Sem este layout a página herdava o
// título e o canonical da home e aparecia para o Google como uma cópia vazia dela.
export const metadata = {
  title: 'Minha conta',
  description: 'Acesse sua conta ou encontre suas músicas pelo número do WhatsApp.',
  alternates: { canonical: '/conta' },
  robots: { index: false, follow: false },
};

export default function ContaLayout({ children }) {
  return children;
}
