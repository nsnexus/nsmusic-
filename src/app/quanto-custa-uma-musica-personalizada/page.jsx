// Guia de preços (29/12/2026). Server Component estático, para ser lido inteiro por buscador e IA.
//
// As faixas de mercado são preços PUBLICADOS por serviços brasileiros, consultados em 29/12/2026:
//   IA: R$ 9,90 a R$ 49,90 · freelancer (marketplace): R$ 30 a R$ 100 + taxa de 20% ·
//   compositor sob encomenda: R$ 149,97 a R$ 284,97 (o mais caro inclui vídeo).
// Ao revisar as faixas, atualizar ATUALIZADO_EM junto. Os preços do NS Music vêm do catálogo.
import Link from 'next/link';
import Image from 'next/image';
import { getPriceForSku } from '@/lib/pricing';
import { SITE_URL } from '@/lib/siteUrl';

const CAMINHO = '/quanto-custa-uma-musica-personalizada';
const TITULO = 'Quanto custa uma música personalizada em 2026';
const DESCRICAO = 'De cerca de R$ 10 a R$ 300: compare o preço, o prazo e o que vem incluído em música feita com IA, por freelancer e por compositor sob encomenda.';
const ATUALIZADO_EM = '2026-12-29';
const preco = (sku) => `R$ ${getPriceForSku(sku).toFixed(2).replace('.', ',')}`;

export const metadata = {
  title: TITULO,
  description: DESCRICAO,
  alternates: { canonical: CAMINHO },
  openGraph: { title: TITULO, description: DESCRICAO, url: CAMINHO, type: 'article', locale: 'pt_BR', siteName: 'NS Music' },
  twitter: { card: 'summary_large_image', title: TITULO, description: DESCRICAO },
  robots: { index: true, follow: true },
};

const OPCOES = [
  {
    nome: 'Site com inteligência artificial',
    preco: 'R$ 10 a R$ 50',
    prazo: 'Minutos',
    bom: 'Presente em cima da hora ou com orçamento curto. Muitos deixam ouvir uma prévia antes de pagar.',
    atencao: 'A voz é gerada por computador. A letra depende do que você conta: história curta dá letra genérica.',
  },
  {
    nome: 'Freelancer em marketplace',
    preco: 'R$ 30 a R$ 100, mais taxa',
    prazo: '1 a 3 dias',
    bom: 'Quem quer conversar com uma pessoa gastando pouco.',
    atencao: 'O resultado varia de um vendedor para outro. Ouça o portfólio e pergunte se a voz é humana ou de IA, porque vários usam IA.',
  },
  {
    nome: 'Compositor sob encomenda',
    preco: 'R$ 150 a R$ 300, ou sob orçamento',
    prazo: 'Dias, conforme a agenda',
    bom: 'Entrada de casamento, música para empresa, ou quando ter uma pessoa compondo faz parte do presente.',
    atencao: 'Combine por escrito o número de revisões, o prazo e quem canta. Estúdio e músicos ao vivo encarecem.',
  },
];

const FAQ = [
  ['Existe música personalizada de graça?',
    'Existem aplicativos de IA com créditos gratuitos. Você mesmo escreve a letra e os comandos, e o plano grátis costuma limitar o uso da música. Vale para experimentar.'],
  ['Por que a diferença de preço é tão grande?',
    'Por causa das horas de trabalho. Um compositor escreve, grava e revisa durante dias. Com IA, letra e gravação saem em minutos, e o custo por música cai.'],
  ['Preciso pagar antes de ouvir?',
    'Depende do serviço. Na NS Music você ouve uma prévia de 60 segundos das duas versões antes de pagar.'],
  ['Posso usar a música na minha empresa ou no Spotify?',
    'Pergunte antes de comprar, em qualquer serviço. O preço de presente normalmente cobre o uso pessoal, e uso comercial pode ter regra e valor próprios.'],
];

const jsonLd = [
  {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: TITULO,
    description: DESCRICAO,
    datePublished: ATUALIZADO_EM,
    dateModified: ATUALIZADO_EM,
    author: { '@type': 'Organization', name: 'NS Music', url: SITE_URL },
    publisher: { '@type': 'Organization', name: 'NS Music', logo: { '@type': 'ImageObject', url: `${SITE_URL}/logo.png` } },
    mainEntityOfPage: `${SITE_URL}${CAMINHO}`,
  },
  {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Início', item: SITE_URL },
      { '@type': 'ListItem', position: 2, name: TITULO, item: `${SITE_URL}${CAMINHO}` },
    ],
  },
];

export default function Page() {
  return (
    <div style={s.wrapper}>
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <header style={s.header} className="glass-panel">
        <div className="container" style={s.headerContainer}>
          <Link href="/" style={s.marca}>
            <Image src="/logo-120.webp" alt="NSMusic" width={36} height={36} style={{ height: '36px', width: 'auto' }} />
            <span className="gradient-text" style={{ fontSize: '1.2rem', fontWeight: '900' }}>NSMusic</span>
          </Link>
          <Link href="/criar" className="btn btn-primary" style={{ padding: '8px 16px', fontSize: '0.85rem', minHeight: '38px', whiteSpace: 'nowrap' }}>
            Criar {preco('audio_only')}
          </Link>
        </div>
      </header>

      <main>
        <article className="container" style={s.artigo}>
          <h1 style={s.h1}>Quanto custa uma música personalizada?</h1>
          <p style={s.resposta}>
            No Brasil, de cerca de <strong>R$ 10 a R$ 300</strong>. Sites com inteligência artificial cobram de R$ 10 a R$ 50 e
            entregam em minutos. Freelancers ficam entre R$ 30 e R$ 100. Um compositor sob encomenda começa perto de R$ 150.
          </p>
          <p style={s.nota}>
            Por NS Music, em 29 de dezembro de 2026. As faixas vêm de preços publicados por serviços brasileiros nessa data e podem
            mudar. A NS Music é um dos sites com IA, então leia sabendo disso.
          </p>

          <h2 style={s.h2}>As três formas de fazer</h2>
          <div style={s.opcoes}>
            {OPCOES.map((o) => (
              <section key={o.nome} style={s.opcao}>
                <h3 style={s.h3}>{o.nome}</h3>
                <p style={s.linhaPreco}><strong style={{ color: 'var(--text-primary)' }}>{o.preco}</strong> · {o.prazo}</p>
                <p style={s.p}><strong>Quando vale:</strong> {o.bom}</p>
                <p style={{ ...s.p, marginBottom: 0 }}><strong>Fique atento:</strong> {o.atencao}</p>
              </section>
            ))}
          </div>

          <h2 style={s.h2}>O que faz o preço subir</h2>
          <ul style={s.lista}>
            <li><strong>Voz e músicos de verdade.</strong> Cantor, violão gravado e estúdio são cobrados por hora ou por diária.</li>
            <li><strong>Revisões.</strong> Alguns serviços incluem uma ou duas, outros cobram cada mudança.</li>
            <li><strong>Extras.</strong> Vídeo com fotos, versão sem voz e carta costumam ser pagos à parte.</li>
            <li><strong>Pressa.</strong> Quem trabalha por encomenda pode cobrar mais para passar você na frente.</li>
          </ul>

          <h2 style={s.h2}>Quanto custa na NS Music</h2>
          <ul style={s.lista}>
            <li><strong>Música, {preco('audio_only')}:</strong> duas versões completas em MP3 HD, com a mesma letra e arranjos diferentes.</li>
            <li><strong>Música com vídeo de fotos, {preco('combo')}.</strong></li>
            <li><strong>Vídeo de fotos avulso, {preco('video_addon')}.</strong> <strong>Carta Virtual, {preco('carta_addon')}.</strong> <strong>Playback, {preco('playback_addon')}.</strong></li>
          </ul>
          <p style={s.p}>
            O pagamento é único, por Pix ou cartão. Você lê a letra antes da gravação e ouve a prévia antes de pagar. A voz é de
            inteligência artificial: se para você é essencial que uma pessoa cante, procure um compositor.
          </p>
          <Link href="/criar" className="btn btn-primary" style={s.cta}>Contar minha história e ouvir a prévia</Link>

          <h2 style={s.h2}>O que conferir antes de pagar, em qualquer lugar</h2>
          <ul style={s.lista}>
            <li>Dá para ouvir algo antes de pagar, nem que seja uma prévia?</li>
            <li>Você lê a letra antes da gravação?</li>
            <li>O valor é único ou é uma assinatura que renova?</li>
            <li>O arquivo é seu para baixar ou só toca dentro do site?</li>
            <li>Tem um contato que responde se algo der errado?</li>
          </ul>

          <h2 style={s.h2}>Perguntas frequentes</h2>
          {FAQ.map(([q, a]) => (
            <details key={q} className="glass-card" style={{ padding: '14px 18px', marginBottom: '10px' }}>
              <summary style={{ fontWeight: '700', cursor: 'pointer', color: 'var(--text-primary)' }}>{q}</summary>
              <p style={{ ...s.p, margin: '10px 0 0' }}>{a}</p>
            </details>
          ))}

          <h2 style={s.h2}>Ideias para começar</h2>
          <p style={s.p}>
            <Link href="/musica-para-esposa" style={s.link}>Música para esposa</Link>,{' '}
            <Link href="/musica-para-mae" style={s.link}>música para mãe</Link>,{' '}
            <Link href="/musica-de-aniversario" style={s.link}>música de aniversário</Link> e{' '}
            <Link href="/musica-para-casamento" style={s.link}>música para casamento</Link>.
          </p>
        </article>
      </main>

      <footer style={s.footer}>
        <div className="container" style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', fontSize: '0.85rem' }}>
          <Link href="/" style={s.footerLink}>Início</Link>
          <Link href="/criar" style={s.footerLink}>Criar música</Link>
          <Link href="/politica-de-privacidade" style={s.footerLink}>Política de Privacidade</Link>
          <Link href="/termos-de-uso" style={s.footerLink}>Termos de Uso</Link>
        </div>
      </footer>
    </div>
  );
}

const s = {
  wrapper: { minHeight: '100vh', backgroundColor: 'var(--bg-primary)' },
  header: { position: 'sticky', top: 0, zIndex: 20, padding: '12px 0', borderBottom: '1px solid var(--border-color)' },
  headerContainer: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' },
  marca: { display: 'flex', alignItems: 'center', gap: '10px', textDecoration: 'none' },
  artigo: { maxWidth: '760px', paddingTop: '44px', paddingBottom: '24px' },
  h1: { fontSize: '2.1rem', lineHeight: '1.2', fontWeight: '800', marginBottom: '18px' },
  h2: { fontSize: '1.5rem', fontWeight: '800', margin: '40px 0 14px' },
  h3: { fontSize: '1.12rem', fontWeight: '800', marginBottom: '4px' },
  resposta: { fontSize: '1.1rem', lineHeight: '1.7', color: 'var(--text-primary)', marginBottom: '12px' },
  nota: { fontSize: '0.88rem', lineHeight: '1.6', color: 'var(--text-muted)' },
  opcoes: { display: 'flex', flexDirection: 'column', gap: '12px' },
  opcao: { padding: '18px 20px', borderRadius: '14px', border: '1px solid var(--border-color)', backgroundColor: 'var(--card-bg)' },
  linhaPreco: { color: 'var(--text-secondary)', marginBottom: '10px' },
  p: { color: 'var(--text-secondary)', lineHeight: '1.7', marginBottom: '10px' },
  lista: { listStyle: 'disc', paddingLeft: '22px', display: 'flex', flexDirection: 'column', gap: '10px', color: 'var(--text-secondary)', lineHeight: '1.65', marginBottom: '14px' },
  cta: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginTop: '6px', padding: '16px 28px', textAlign: 'center', whiteSpace: 'normal' },
  link: { color: 'var(--primary)', fontWeight: '600' },
  footer: { marginTop: '32px', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--card-bg)', padding: '28px 0' },
  footerLink: { color: 'var(--text-muted)' },
};
