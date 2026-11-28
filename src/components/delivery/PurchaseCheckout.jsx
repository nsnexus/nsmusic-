'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Zap, CreditCard, Loader2, Copy, CheckCircle2, RefreshCw, LockKeyhole, ChevronDown, QrCode, Check } from 'lucide-react';
import PixQrCode from '@/components/PixQrCode';
import { copiarTexto } from '@/lib/copiarTexto';
import PacotesCompactos from './PacotesCompactos';
import { auth } from '@/lib/authClient';
import { requestPixCharge } from '@/lib/pixCheckout';
import { deliveryPackages, formatBrl } from '@/lib/deliveryPackages';
import { getPriceForSku } from '@/lib/pricing';
import { PIX_CLIENT_MAX_AGE_MS } from '@/lib/pixValidade';
import CartaoStripe from '@/components/pagamento/CartaoStripe';
import PaymentSheetStyles from '@/components/pagamento/PaymentSheetStyles';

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
  const [cartaoAberto, setCartaoAberto] = useState(false);
  const busyRef = useRef(false);
  const panel = useRef(null);
  const summary = useRef(null);
  const manualCode = useRef(null);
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
  const payWithCard = (origem = 'o1') => {
    if (busyRef.current || payingCard) return;
    setError('');
    setCartaoAberto(origem);
  };

  // Formulário do cartão no corpo da página, no lugar do botão que o cliente tocou (27/11/2026).
  const cartaoEmbutido = (origem) => (cartaoAberto === origem ? (
    <CartaoStripe
      embutido
      orderId={orderId}
      sku={pack.sku}
      onPago={() => { setCartaoAberto(false); onApproved(); }}
      onFechar={() => setCartaoAberto(false)}
      onFalhaAoAbrir={() => { setCartaoAberto(false); abrirCheckoutHospedado(); }}
    />
  ) : null);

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

  // Toque no pacote = escolhe e já gera o PIX (pedido do dono, 19/11/2026: sem o botão extra).
  const escolherEPagar = sku => {
    if (busy || busyRef.current) return;
    // Tocar de novo no mesmo pacote com PIX ainda válido: reaproveita, não gera outra cobrança.
    if (sku === selected && pix?.qrCode && pix.sku === sku && Date.now() - new Date(pix.generatedAt).getTime() < MAX_AGE) {
      setReview(true);
      panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      return;
    }
    choose(sku);
    generate(sku);
  };

  const choose = sku => {
    if (busy) return;
    setSelected(sku);
    setReview(false);
    setPix(null);
    setError('');
    setMessage('');
    setPixCopied(false);
    setCartaoAberto(false);
    // A lista compacta (PacotesCompactos) já mostra o botão de pagar logo abaixo: não rola a tela.
  };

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

      {/* Fora da oferta de recuperação, a lista já é a escolha e o pagamento (tocar = PIX): o card
          "Seu pacote" repetia o pacote e o botão. Ficou só o atalho para cartão. */}
      {!recovery && !review && (
        cartaoEmbutido('o1') || (
<button
          type="button"
          onClick={() => payWithCard('o1')}
          disabled={busy || payingCard}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', width: '100%', margin: '10px 0 0', padding: '8px', background: 'transparent', border: 'none', color: 'var(--nx-muted, #4e4653)', fontSize: '0.84rem', fontWeight: 600, textDecoration: 'underline', cursor: (busy || payingCard) ? 'default' : 'pointer' }}
        >
          {payingCard
            ? (<><Loader2 size={15} aria-hidden="true" /> Abrindo checkout seguro…</>)
            : (<><CreditCard size={15} aria-hidden="true" /> Prefere cartão de crédito? Pagar {formatBrl(pack.price)} no cartão</>)}
        </button>)
      )}

      {/* Barra de Resumo e Ação de Compra (só na oferta de recuperação, que não mostra a lista) */}
      {recovery && !review && (
      <div
        className="nx-card nx-checkout-summary"
        ref={summary}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          background: '#ffffff',
          border: '1.5px solid var(--nx-line, #e7e0e8)',
          borderRadius: '16px',
          padding: '22px 20px',
          margin: '24px 0 16px',
          boxSizing: 'border-box',
          width: '100%',
          maxWidth: '100%',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <span style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--nx-purple, #67408b)' }}>
              Seu pacote
            </span>
            <div style={{ fontSize: '1.25rem', color: 'var(--nx-ink, #29232d)', margin: '4px 0 4px', fontWeight: '800' }}>
              <strong>{pack.label}</strong>
            </div>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--nx-muted, #4e4653)' }}>
              {pack.includes.join(' · ')}
            </p>
          </div>
          <div style={{ fontSize: '1.55rem', fontWeight: '900', color: 'var(--nx-ink, #29232d)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
            {formatBrl(pack.price)}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%' }}>
          <button
            type="button"
            className="nx-button nx-primary nx-pay-anim"
            disabled={busy || payingCard}
            onClick={generate}
            style={{
              width: '100%',
              maxWidth: '100%',
              boxSizing: 'border-box',
              padding: '16px 20px',
              fontSize: '1.05rem',
              fontWeight: '800',
              borderRadius: '14px',
              background: 'var(--nx-pay, #059669)',
              color: '#ffffff',
              border: 'none',
              cursor: (busy || payingCard) ? 'default' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              transition: 'all 0.15s ease',
              minHeight: '52px',
            }}
          >
            {busy ? (<><Loader2 size={18} aria-hidden="true" /><span>Preparando seu PIX…</span></>) : (<><Zap size={18} aria-hidden="true" /><span>Pagar Agora com PIX ({formatBrl(pack.price)})</span><ArrowRight size={18} aria-hidden="true" /></>)}
          </button>

          {cartaoEmbutido('o2') || (
<button
            type="button"
            className="nx-button"
            disabled={busy || payingCard}
            onClick={() => payWithCard('o2')}
            style={{
              width: '100%',
              maxWidth: '100%',
              boxSizing: 'border-box',
              padding: '13px 20px',
              fontSize: '0.96rem',
              fontWeight: '700',
              borderRadius: '14px',
              background: '#ffffff',
              color: 'var(--nx-ink, #29232d)',
              border: '1.5px solid var(--nx-line, #cfc6d1)',
              cursor: (busy || payingCard) ? 'default' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              transition: 'all 0.15s ease',
              minHeight: '46px',
            }}
          >
            {payingCard ? (<><Loader2 size={18} aria-hidden="true" /><span>Abrindo checkout seguro…</span></>) : (<><CreditCard size={18} aria-hidden="true" /><span>Pagar com Cartão de Crédito</span></>)}
          </button>)}
        </div>
      </div>
      )}

      {/* Checkout compacto: o valor e a ação principal aparecem antes de qualquer detalhe. */}
      {review && (
        <div className="nx-payment-sheet" id="checkout-panel" ref={panel}>
          <PaymentSheetStyles />
          <h2 className="pay-title">Finalizar pagamento</h2>
          <p className="pay-package">{pack.label}</p>
          <div className="pay-total"><span>Total a pagar</span><strong>{formatBrl(pack.price)}</strong></div>

          {error && <p className="pay-feedback pay-error" role="alert">{error}</p>}
          {busy && <p className="pay-feedback" role="status">Preparando seu pagamento…</p>}
          {!pix && !busy && error && (
            <button type="button" className="pay-action pay-primary" onClick={generate}>Tentar PIX novamente</button>
          )}

          {pix?.qrCode && (
            <>
              <div className="pay-method"><Zap size={18} color="#087b57" aria-hidden="true" /><h3>Pix Copia e Cola</h3></div>
              <p className="pay-help">Copie o código e cole na opção Pix Copia e Cola do seu banco. Depois, volte para esta página.</p>
              <button type="button" className="pay-action pay-primary" onClick={async () => {
                try {
                  if (!(await copiarTexto(pix.qrCode))) throw new Error('copia_falhou');
                  setError('');
                  setPixCopied(true);
                  setMessage('Código PIX copiado. Cole no aplicativo do seu banco.');
                  setTimeout(() => setPixCopied(false), 4000);
                } catch {
                  if (manualCode.current) manualCode.current.open = true;
                  setError('Não foi possível copiar automaticamente. Selecione o código abaixo para copiar manualmente.');
                }
              }}>
                {pixCopied ? <><CheckCircle2 size={20} aria-hidden="true" />Código PIX copiado!</> : <><Copy size={20} aria-hidden="true" />Copiar código PIX</>}
              </button>
              {message && <p className="pay-feedback" role="status">{message}</p>}
              <p className="pay-status"><RefreshCw size={15} aria-hidden="true" />Aguardando confirmação do pagamento</p>
              <button type="button" className="pay-action" onClick={check} disabled={checking}>
                {checking ? <><Loader2 size={17} aria-hidden="true" />Consultando pagamento…</> : <><RefreshCw size={17} aria-hidden="true" />Já paguei · Verificar pagamento</>}
              </button>
              <div style={{ marginTop: 12 }}>
                <details className="pay-details">
                  <summary><QrCode size={17} aria-hidden="true" />Ver QR Code<ChevronDown size={16} aria-hidden="true" /></summary>
                  <div style={{ display:'flex', justifyContent:'center', padding:'4px 0 16px' }}><PixQrCode payload={pix.qrCode} size={180} /></div>
                </details>
                <details className="pay-details" ref={manualCode}>
                  <summary><Copy size={17} aria-hidden="true" />Ver código para copiar manualmente<ChevronDown size={16} aria-hidden="true" /></summary>
                  <textarea className="pay-code" aria-label="Código PIX Copia e Cola" readOnly value={pix.qrCode} onClick={event => event.currentTarget.select()} />
                </details>
              </div>
              {pix.provider === 'static' && (
                <div style={{ marginTop: '16px' }}>
                  <p className="nx-message" style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: '10px', borderRadius: '8px', fontSize: '0.84rem' }}>
                    Após pagar este PIX de contingência, envie seu comprovante para conferência.
                  </p>
                  <label className="nx-field" style={{ marginTop: '8px' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: '600' }}>Anexar comprovante</span>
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
                  {receiptStatus === 'failed' && <p className="nx-message nx-error" style={{ fontSize: '0.82rem' }}>Não conseguimos confirmar. Use o suporte no final da página para enviar o comprovante.</p>}
                </div>
              )}
            </>
          )}

          <div className="pay-alternative">
            {cartaoEmbutido('o3') || (
              <button type="button" className="pay-action" onClick={() => payWithCard('o3')} disabled={payingCard || busy}>
                {payingCard ? <><Loader2 size={18} aria-hidden="true" />Abrindo cartão…</> : <><CreditCard size={19} aria-hidden="true" />Pagar com cartão de crédito</>}
              </button>
            )}
          </div>
          <details className="pay-details" style={{ marginTop: 10 }}>
            <summary>O que está incluído<ChevronDown size={16} aria-hidden="true" /></summary>
            <ul className="pay-includes">
              {pack.includes.map(item => <li key={item}><Check size={15} aria-hidden="true" /><span>{item}</span></li>)}
            </ul>
          </details>
          <p className="pay-footer"><LockKeyhole size={14} aria-hidden="true" /><span>Pagamento único, sem assinatura. Sua música fica salva até a confirmação.</span></p>
        </div>
      )}
    </section>
  );
}
