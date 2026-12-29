'use client';

// Miolo do pop-up do NS Convites, com a cara do próprio site (noite roxa e dourado) e três modelos
// reais da vitrine em leque. As imagens e o texto por ocasião vêm de src/lib/ofertaConvite.js.
const POSICOES = [
  { left: '9%', transform: 'rotate(-9deg)', width: '30%', top: '44px', zIndex: 1 },
  { left: '32%', transform: 'none', width: '36%', top: '22px', zIndex: 2 },
  { left: '61%', transform: 'rotate(9deg)', width: '30%', top: '44px', zIndex: 1 },
];

export default function OfertaConvite({ titulo, imagens, link, onFechar }) {
  return (
    <div style={{ background: 'radial-gradient(circle at 50% 22%, #4A2F86 0%, #241847 48%, #130E26 100%)', color: '#fff', textAlign: 'center' }}>
      <div aria-hidden="true" style={{ position: 'relative', height: '268px', overflow: 'hidden' }}>
        {imagens.map((img, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={img} src={img} alt="" style={{ position: 'absolute', aspectRatio: '9 / 16', objectFit: 'cover', borderRadius: '12px', boxShadow: '0 14px 34px rgba(0,0,0,0.5)', border: '1px solid rgba(255, 224, 168, 0.55)', ...POSICOES[i] }} />
        ))}
      </div>
      <div style={{ padding: '14px 22px 18px' }}>
        <h2 id="oferta-titulo" style={{ margin: '0 0 8px', textWrap: 'balance', fontSize: '25px', lineHeight: 1.2, fontWeight: 700, color: '#fff', fontFamily: 'var(--font-playfair), Georgia, serif' }}>
          {titulo}
        </h2>
        <p style={{ margin: '0 0 16px', fontSize: '15px', lineHeight: 1.45, color: '#D9D0EE' }}>
          Convite animado para mandar no WhatsApp, com mapa e confirmação de presença. Você vê a prévia antes de pagar.
        </p>
        <a href={link} target="_blank" rel="noopener" onClick={onFechar} style={{ display: 'block', textDecoration: 'none', fontWeight: 700, fontSize: '16px', padding: '14px', borderRadius: '999px', background: 'linear-gradient(100deg, #FFE9BC, #EDBB78)', color: '#241847' }}>
          Escolher o modelo do convite
        </a>
        <button type="button" onClick={onFechar} style={{ width: '100%', minHeight: '42px', marginTop: '4px', border: 'none', background: 'transparent', color: '#C6BADF', fontSize: '14px', fontFamily: 'inherit', cursor: 'pointer' }}>
          Agora não
        </button>
      </div>
    </div>
  );
}
