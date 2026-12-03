'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Zap, CreditCard, Loader2, Copy, CheckCircle2, RefreshCw, Lock, ChevronDown, Check } from 'lucide-react';
import PixQrCode from '@/components/PixQrCode';
import { copiarTexto } from '@/lib/copiarTexto';
import PacotesCompactos from './PacotesCompactos';
import { auth } from '@/lib/authClient';
import { requestPixCharge } from '@/lib/pixCheckout';
import { deliveryPackages, formatBrl } from '@/lib/deliveryPackages';
import { getPriceForSku } from '@/lib/pricing';
import { PIX_CLIENT_MAX_AGE_MS } from '@/lib/pixValidade';
import CartaoStripe from '@/components/pagamento/CartaoStripe';

// Mesma validade do Pix da Efí, com margem (src/lib/pixValidade.js).
const MAX_AGE = PIX_CLIENT_MAX_AGE_MS;

export default function PurchaseCheckout({ orderId, promo, onCharge, receiptStatus, onReceipt, onApproved }) {
  const catalog = deliveryPackages();
  // Pré-seleciona por padrão o pacote 'combo' (R$ 16,89 / R$ 16,90 — Música + Vídeo)
  const [selected, setSelected] = useState('combo');
  const [review, setReview] = useState(false);
  const [pix, setPix] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pixCopied, setPixCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const [payingCard, setPayingCard] = useState(false);
  // Forma de pagar escolhida no painel: 'pix' (padrão) ou 'cartao' (Stripe dentro do site).
  const [metodo, setMetodo] = useState('pix');
  const busyRef = useRef(false);
  const panel = useRef(null);
  const attempts = useRef(0);
  const recovery = promo === '24h' || promo === '48h';
  const pack = recovery
    ? { sku: `recovery_combo_${promo}`, label: 'Sua oferta especial', price: getPriceForSku(`recovery_combo_${promo}`), includes: ['2 músicas completas em MP3 HD', 'Vídeo homenagem com fotos'] }
    : catalog.find(item => item.sku === selected) || catalog.find(item => item.sku === 'combo') || catalog[0];

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`pixInfo_${orderId}`) || 'null');
      const allowedSku = recovery ? saved?.sku === `recovery_combo_${promo}` : catalog.some(item => item.sku === saved?.sku);
      if (saved?.qrCode && saved.generatedAt && Date.now() - new Date(saved.generatedAt).getTime() < MAX_AGE && allowedSku) {
        setPix(saved);
        setSelected(saved.sku);
        setReview(true);
        onCharge?.(saved);
      }
    } catch {}
    // Catalog and onCharge are derived render values; restore once per order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, promo]);

  useEffect(() => {
    if (review) panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [review]);

  useEffect(() => {
    if (!pix?.paymentId) return;
    let stopped = false;
    let timer;
    attempts.current = 0;
    const poll = async () => {
      try {
        const response = await fetch(`/api/payments/status?orderId=${encodeURIComponent(orderId)}&paymentId=${encodeURIComponent(pix.paymentId)}`, { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (!stopped && response.ok && data.status === 'approved') { onApproved(); return; }
      } catch {}
      if (!stopped && ++attempts.current < 150) timer = setTimeout(poll, 4000);
      else if (!stopped) setMessage('A confirmação do PIX ainda não chegou. O sistema identifica o pagamento automaticamente assim que o banco processar.');
    };
    timer = setTimeout(poll, 4000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [orderId, pix?.paymentId, onApproved]);

  // `skuEscolhido`: quando o PIX é gerado no mesmo toque que escolhe o pacote (lista compacta), o
  // estado `selected` ainda não mudou nesta renderização — o SKU vem direto do toque.
  const generate = async (skuEscolhido) => {
    if (busyRef.current) return;
    const sku = typeof skuEscolhido === 'string' ? skuEscolhido : pack.sku;
    setReview(true);
    if (pix?.qrCode && pix.sku === sku && Date.now() - new Date(pix.generatedAt).getTime() < MAX_AGE) {
      panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await requestPixCharge({ orderId, sku });
      if (!result.ok) throw new Error(result.error);
      // Efí fora do ar: o servidor devolve o link de pagamento da InfinitePay (sem QR). Leva o
      // cliente para lá, igual ao /criar — antes esta tela mostrava erro e a venda travava.
      if (result.data?.checkoutUrl && !result.data?.qrCode) {
        window.location.href = result.data.checkoutUrl;
        return;
      }
      if (!result.data?.paymentId || !result.data?.qrCode) throw new Error('Não foi possível preparar o código PIX. Tente novamente.');
      const charge = { ...result.data, sku, generatedAt: new Date().toISOString() };
      setPix(charge);
      onCharge?.(charge);
      try { localStorage.setItem(`pixInfo_${orderId}`, JSON.stringify(charge)); } catch {}
      // Leva a tela até o código PIX (copiar e colar).
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
      }
    } catch (failure) {
      setError(failure.message || 'Não foi possível gerar o PIX. Tente novamente.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const check = async () => {
    if (checking || !pix?.paymentId) return;
    setChecking(true);
    setMessage('');
    try {
      const res = await fetch(`/api/payments/status?orderId=${encodeURIComponent(orderId)}&paymentId=${encodeURIComponent(pix.paymentId)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error('Não foi possível consultar agora.');
      if (data.status === 'approved') onApproved();
      else setMessage('Seu pagamento ainda está sendo processado. Você pode consultar novamente em alguns instantes.');
    } catch {
      setMessage('Falha de conexão. Sua música está salva; tente consultar novamente.');
    } finally {
      setChecking(false);
    }
  };


  // Cartão dentro do site (Stripe). Se não abrir, cai no checkout hospedado da Stripe.
  const abrirCheckoutHospedado = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setPayingCard(true);
    setError('');
    try {
      const res = await fetch('/api/payments/stripe/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId,
          sku: pack.sku,
          forceProvider: 'stripe',
          successUrl: typeof window !== 'undefined' ? window.location.origin + '/entrega?orderId=' + encodeURIComponent(orderId) + '&session_id={CHECKOUT_SESSION_ID}&paid=stripe' : undefined,
          cancelUrl: typeof window !== 'undefined' ? window.location.origin + '/entrega?orderId=' + encodeURIComponent(orderId) + '&cancel=stripe' : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.checkoutUrl) {
        throw new Error(data?.error || 'Não foi possível iniciar o pagamento com cartão.');
      }
      window.location.href = data.checkoutUrl;
    } catch (err) {
      setError(err?.message || 'Falha ao conectar com o serviço de pagamento com cartão.');
      setPayingCard(false);
      busyRef.current = false;
    }
  };

  // Troca a forma de pagar dentro do painel. Pix só é gerado quando o cliente escolhe Pix.
  const escolherMetodo = (novo) => {
    if (busy || busyRef.current) return;
    setError('');
    setMetodo(novo);
    if (novo === 'pix' && !(pix?.qrCode && pix.sku === pack.sku && Date.now() - new Date(pix.generatedAt).getTime() < MAX_AGE)) generate();
  };

  // Atalho "prefere cartão?": abre o painel já no cartão, sem gerar cobrança Pix.
  const abrirCartao = () => {
    if (busy || busyRef.current) return;
    setError('');
    setMetodo('cartao');
    setReview(true);
  };

  // Toque no pacote = escolhe e já gera o PIX (pedido do dono, 19/11/2026: sem o botão extra).
  const escolherEPagar = sku => {
    if (busy || busyRef.current) return;
    // Tocar de novo no mesmo pacote com PIX ainda válido: reaproveita, não gera outra cobrança.
    if (sku === selected && pix?.qrCode && pix.sku === sku && Date.now() - new Date(pix.generatedAt).getTime() < MAX_AGE) {
      setMetodo('pix');
      setReview(true);
      panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      return;
    }
    choose(sku);
    setMetodo('pix');
    generate(sku);
  };

  const choose = sku => {
    if (busy) return;
    setSelected(sku);
    setReview(false);
    setPix(null);
    setError('');
    setMessage('');
    setMetodo('pix');
    // A lista compacta (PacotesCompactos) já mostra o botão de pagar logo abaixo: não rola a tela.
  };

  const ACCENT = '#c2255c';
  const opcao = (id, titulo, subtitulo, icone) => {
    const ativo = metodo === id;
    return (
      <button
        key={id}
        type="button"
        role="radio"
        aria-checked={ativo}
        onClick={() => escolherMetodo(id)}
        disabled={busy || payingCard}
        style={{
          display: 'flex', alignItems: 'center', gap: 14, width: '100%', textAlign: 'left',
          padding: '14px 16px', borderRadius: 16, cursor: (busy || payingCard) ? 'default' : 'pointer',
          background: ativo ? '#fdf5f8' : '#fff', border: `1.5px solid ${ativo ? ACCENT : '#e4dbe5'}`,
          boxShadow: ativo ? '0 0 0 3px rgba(194,37,92,0.10)' : 'none', color: '#2a1e2e', font: 'inherit',
        }}
      >
        <span aria-hidden="true" style={{ flexShrink: 0, width: 22, height: 22, borderRadius: '50%', border: `2px solid ${ativo ? ACCENT : '#cbbfcd'}`, display: 'grid', placeItems: 'center' }}>
          {ativo ? <span style={{ width: 10, height: 10, borderRadius: '50%', background: ACCENT }} /> : null}
        </span>
        <span aria-hidden="true" style={{ flexShrink: 0, display: 'grid', placeItems: 'center', width: 32, color: '#2a1e2e' }}>{icone}</span>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: '1.02rem', fontWeight: 700, lineHeight: 1.3 }}>{titulo}</span>
          <span style={{ display: 'block', fontSize: '0.84rem', color: '#6c5f70', lineHeight: 1.35 }}>{subtitulo}</span>
        </span>
      </button>
    );
  };

  const botaoPrincipal = { width: '100%', minHeight: 54, padding: '14px 18px', borderRadius: 14, border: 'none', background: '#087b57', color: '#fff', font: 'inherit', fontSize: '1.02rem', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer' };
  const botaoSecundario = { width: '100%', minHeight: 48, padding: '12px 16px', borderRadius: 14, border: '1.5px solid #d9d0db', background: '#fff', color: '#2a1e2e', font: 'inherit', fontSize: '0.95rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer' };

  return (
    <section id="pagamento" aria-label="Escolher e comprar seu presente" style={{ marginTop: '32px' }}>
      <div className="nx-section-heading" style={{ marginBottom: '12px' }}>
        <h2 style={{ font: '1.5rem/1.2 var(--nx-display, Georgia, serif)', color: 'var(--nx-ink, #29232d)', margin: '0 0 4px' }}>
          Como você quer emocionar?
        </h2>
        <p style={{ color: 'var(--nx-soft, #6c636f)', fontSize: '0.82rem', margin: 0 }}>
          Todas liberam suas músicas completas, sem corte. Pagamento único, sem assinatura.
        </p>
      </div>

      {!recovery && (
        <PacotesCompactos
          selecionado={selected}
          onSelect={escolherEPagar}
          pagarAoEscolher
          pagando={busy}
          disabled={busy || payingCard}
        />
      )}

      {/* Atalho para quem prefere cartão: abre o painel já no cartão. */}
      {!recovery && !review && (
        <button
          type="button"
          onClick={abrirCartao}
          disabled={busy || payingCard}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', width: '100%', margin: '10px 0 0', padding: '8px', background: 'transparent', border: 'none', color: 'var(--nx-muted, #4e4653)', fontSize: '0.84rem', fontWeight: 600, textDecoration: 'underline', cursor: (busy || payingCard) ? 'default' : 'pointer' }}
        >
          <CreditCard size={15} aria-hidden="true" /> Prefere cartão de crédito? Pagar {formatBrl(pack.price)} no cartão
        </button>
      )}

      {/* Oferta de recuperação: não tem a lista de pacotes, então mostra o resumo e abre o painel. */}
      {recovery && !review && (
        <div style={{ background: '#fff', border: '1.5px solid var(--nx-line, #e7e0e8)', borderRadius: 16, padding: '20px', margin: '16px 0', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <strong style={{ display: 'block', fontSize: '1.2rem', color: 'var(--nx-ink, #29232d)' }}>{pack.label}</strong>
              <span style={{ fontSize: '0.84rem', color: 'var(--nx-muted, #4e4653)' }}>{pack.includes.join(' · ')}</span>
            </div>
            <strong style={{ fontSize: '1.5rem', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatBrl(pack.price)}</strong>
          </div>
          <button type="button" disabled={busy || payingCard} onClick={() => { setMetodo('pix'); generate(); }} style={{ ...botaoPrincipal, opacity: (busy || payingCard) ? 0.7 : 1 }}>
            {busy ? <><Loader2 size={18} aria-hidden="true" />Preparando seu Pix…</> : <>Pagar com Pix · {formatBrl(pack.price)}</>}
          </button>
          <button type="button" disabled={busy || payingCard} onClick={abrirCartao} style={botaoSecundario}>
            <CreditCard size={18} aria-hidden="true" />Pagar com cartão
          </button>
        </div>
      )}

      {/* Painel de pagamento: valor, forma de pagar e o conteúdo da forma escolhida. */}
      {review && (
        <div
          id="checkout-panel"
          ref={panel}
          style={{ marginTop: 20, border: '1px solid #ecdfe8', borderRadius: 22, background: '#fff', padding: 'clamp(18px, 5vw, 28px)', boxShadow: '0 6px 24px rgba(103, 64, 139, 0.08)', boxSizing: 'border-box', width: '100%' }}
        >
          {pix?.qrCode && metodo === 'pix' && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 999, background: '#e9f7ef', color: '#1b7a43', fontSize: '0.9rem', fontWeight: 800, marginBottom: 14 }}>
              <Check size={16} aria-hidden="true" /> Seu Pix está pronto
            </span>
          )}
          <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: ACCENT }}>Pagamento do seu pedido</p>
          <h2 style={{ font: '1.6rem/1.25 var(--nx-display, Georgia, serif)', color: 'var(--nx-ink, #29232d)', margin: '4px 0 16px' }}>{pack.label}</h2>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '16px 18px', borderRadius: 16, background: '#fdf1f5' }}>
            <span style={{ fontWeight: 700, color: '#2a1e2e' }}>Total a pagar</span>
            <strong style={{ fontSize: '1.7rem', color: ACCENT, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{formatBrl(pack.price)}</strong>
          </div>

          <h3 id="forma-de-pagar" style={{ margin: '22px 0 10px', fontSize: '1.05rem', fontWeight: 800, color: '#2a1e2e' }}>Como você quer pagar?</h3>
          <div role="radiogroup" aria-labelledby="forma-de-pagar" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {opcao('pix', 'Pix', 'Liberação em cerca de 1 minuto', <Zap size={26} color="#32bcad" aria-hidden="true" />)}
            {opcao('cartao', 'Cartão de crédito', 'Sem sair do site · Google Pay quando disponível', <CreditCard size={26} aria-hidden="true" />)}
          </div>

          {error && <p role="alert" style={{ margin: '14px 0 0', background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 14px', borderRadius: 12, fontSize: '0.88rem' }}>{error}</p>}

          {metodo === 'cartao' && (
            <div style={{ marginTop: 16 }}>
              <CartaoStripe
                embutido
                semCabecalho
                orderId={orderId}
                sku={pack.sku}
                onPago={() => onApproved()}
                onFechar={() => escolherMetodo('pix')}
                onFalhaAoAbrir={() => abrirCheckoutHospedado()}
              />
            </div>
          )}

          {metodo === 'pix' && (
            <div style={{ marginTop: 16 }}>
              {busy && <p role="status" style={{ margin: 0, background: '#faf5f8', border: '1px solid #ecdfe8', color: '#67408b', padding: '10px 14px', borderRadius: 12, fontSize: '0.88rem' }}>Preparando seu Pix…</p>}

              {!pix?.qrCode && !busy && (
                <button type="button" onClick={generate} style={{ ...botaoPrincipal, background: '#67408b' }}>
                  {error ? 'Tentar Pix novamente' : 'Gerar Pix'}
                </button>
              )}

              {pix?.qrCode && (
                <div style={{ background: '#fbf7f9', border: '1px solid #ecdfe8', borderRadius: 16, padding: 'clamp(14px, 4vw, 20px)' }}>
                  <p style={{ fontSize: '0.92rem', color: '#4b4150', margin: '0 0 14px', lineHeight: 1.55 }}>
                    Copie o código abaixo, abra o app do seu banco e escolha <strong>Pix Copia e Cola</strong>. Depois de pagar, volte aqui e a sua música libera em cerca de 1 minuto.
                  </p>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([40, 30, 40]);
                        if (!(await copiarTexto(pix.qrCode))) throw new Error('copia_falhou');
                        setError('');
                        setPixCopied(true);
                        setMessage('Código Pix copiado. Cole no app do seu banco.');
                        setTimeout(() => setPixCopied(false), 4000);
                      } catch {
                        setError('Não foi possível copiar automaticamente. Abra "Ver código" abaixo e copie manualmente.');
                      }
                    }}
                    style={botaoPrincipal}
                  >
                    {pixCopied ? <><CheckCircle2 size={20} aria-hidden="true" />Código Pix copiado!</> : <><Copy size={20} aria-hidden="true" />Copiar código Pix</>}
                  </button>

                  <button type="button" onClick={check} disabled={checking} style={{ ...botaoSecundario, marginTop: 10, opacity: checking ? 0.7 : 1 }}>
                    <RefreshCw size={17} aria-hidden="true" />{checking ? 'Consultando…' : 'Já paguei · Verificar pagamento'}
                  </button>

                  <details style={{ marginTop: 12, borderTop: '1px solid #ecdfe8' }}>
                    <summary style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 46, color: '#67408b', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 700, listStyle: 'none' }}>
                      Ver QR Code e código <ChevronDown size={16} aria-hidden="true" />
                    </summary>
                    <div style={{ padding: '8px 0 12px', display: 'flex', justifyContent: 'center' }}>
                      <PixQrCode payload={pix.qrCode} size={180} />
                    </div>
                    <label style={{ display: 'block' }}>
                      <span style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, margin: '0 0 6px', color: '#2a1e2e' }}>Código Pix Copia e Cola</span>
                      <textarea
                        readOnly
                        value={pix.qrCode}
                        onClick={(e) => { try { e.target.select(); } catch {} }}
                        style={{ width: '100%', height: 84, boxSizing: 'border-box', fontSize: '0.78rem', fontFamily: 'monospace', padding: '10px 12px', borderRadius: 10, background: '#fff', color: '#2a1e2e', border: '1.5px solid #d9d0db', resize: 'none' }}
                      />
                    </label>
                  </details>

                  {pix.provider === 'static' && (
                    <div style={{ marginTop: 14 }}>
                      <p style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: 10, borderRadius: 8, fontSize: '0.84rem', margin: 0 }}>
                        Após pagar este Pix de contingência, envie seu comprovante para conferência.
                      </p>
                      <label style={{ display: 'block', marginTop: 8 }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Anexar comprovante</span>
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          disabled={receiptStatus === 'uploading'}
                          onChange={event => {
                            const file = event.target.files?.[0];
                            if (file) onReceipt(file);
                          }}
                        />
                      </label>
                      {receiptStatus === 'uploading' && <p role="status" style={{ fontSize: '0.82rem', color: '#67408b' }}>Conferindo seu comprovante…</p>}
                      {receiptStatus === 'failed' && <p role="alert" style={{ fontSize: '0.82rem', color: '#b91c1c' }}>Não conseguimos confirmar. Use o suporte no final da página para enviar o comprovante.</p>}
                    </div>
                  )}
                </div>
              )}

              {message && (
                <p role="status" style={{ margin: '12px 0 0', background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', padding: '10px 14px', borderRadius: 12, fontSize: '0.86rem' }}>{message}</p>
              )}
            </div>
          )}

          <p style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: '0.8rem', color: '#7d7281', margin: '18px 0 0', lineHeight: 1.5 }}>
            <Lock size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <span>Pagamento único, sem assinatura. A liberação acontece quando o pagamento é confirmado e sua música continua salva se você fechar a página.</span>
          </p>
        </div>
      )}
    </section>
  );
}
