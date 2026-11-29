import StudioFrame from './StudioFrame';

export const metadata = {
  title: 'Estúdio Musical',
  robots: { index: false, follow: false },
  alternates: { canonical: '/estudio-musical' },
};

export default function StudioPage() {
  return <StudioFrame />;
}
