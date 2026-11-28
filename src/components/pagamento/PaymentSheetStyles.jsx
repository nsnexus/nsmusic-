// Visual compartilhado pelos checkouts de criação e entrega.
export default function PaymentSheetStyles() {
  return (
    <style>{`
            .nx-payment-sheet { box-sizing:border-box; width:100%; min-width:0; margin-top:20px; padding:clamp(16px, 4vw, 28px); border:1px solid var(--nx-line,#e7e0e8); border-radius:16px; background:#fff; color:var(--nx-ink,#29232d); scroll-margin-top:16px; }
            .nx-payment-sheet *, .nx-payment-sheet *::before, .nx-payment-sheet *::after { box-sizing:border-box; }
            .nx-payment-sheet h2, .nx-payment-sheet h3, .nx-payment-sheet p { margin:0; }
            .nx-payment-sheet .pay-title { font-size:1.2rem; font-weight:750; line-height:1.35; letter-spacing:-.02em; }
            .nx-payment-sheet .pay-package { font-size:.9rem; line-height:1.45; color:#554b5a; margin-top:4px; }
            .nx-payment-sheet .pay-total { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:4px 12px; padding:16px 0; margin-top:12px; border-top:1px solid #e7e0e8; border-bottom:1px solid #e7e0e8; }
            .nx-payment-sheet .pay-total span { font-size:.9rem; color:#554b5a; }
            .nx-payment-sheet .pay-total strong { font-size:clamp(1.65rem,5vw,2rem); line-height:1.2; letter-spacing:-.025em; font-weight:800; font-variant-numeric:tabular-nums; white-space:nowrap; }
            .nx-payment-sheet .pay-method { display:flex; align-items:center; gap:8px; margin-top:20px; }
            .nx-payment-sheet .pay-method h3 { font-size:1rem; font-weight:750; line-height:1.4; }
            .nx-payment-sheet .pay-help { font-size:.875rem; line-height:1.55; color:#554b5a; margin:8px 0 14px; }
            .nx-payment-sheet .pay-action { appearance:none; width:100%; min-height:48px; padding:12px 14px; border-radius:10px; font:inherit; font-size:.9rem; font-weight:700; line-height:1.35; display:flex; align-items:center; justify-content:center; gap:9px; text-align:center; cursor:pointer; border:1px solid #d9d2dd; color:#29232d; background:#fff; transition:background .15s ease,border-color .15s ease; }
            .nx-payment-sheet .pay-action svg { flex-shrink:0; }
            .nx-payment-sheet .pay-action:not(:disabled):hover { background:#f7f4f8; }
            .nx-payment-sheet .pay-primary { min-height:54px; background:#087b57; border-color:#087b57; color:#fff; font-size:1rem; }
            .nx-payment-sheet .pay-primary:not(:disabled):hover { background:#066749; border-color:#066749; }
            .nx-payment-sheet .pay-action:disabled { opacity:.65; cursor:wait; }
            .nx-payment-sheet :is(button,summary,textarea,input):focus-visible { outline:2px solid #67408b; outline-offset:3px; }
            .nx-payment-sheet .pay-status { display:flex; align-items:center; gap:8px; color:#554b5a; font-size:.8rem; line-height:1.5; margin:12px 0; }
            .nx-payment-sheet .pay-status svg { flex-shrink:0; color:#67408b; }
            .nx-payment-sheet .pay-details { border-bottom:1px solid #e7e0e8; }
            .nx-payment-sheet .pay-details > summary { display:flex; align-items:center; gap:8px; min-height:46px; padding:10px 0; color:#554b5a; font-size:.85rem; font-weight:600; line-height:1.4; cursor:pointer; list-style:none; }
            .nx-payment-sheet .pay-details > summary::-webkit-details-marker { display:none; }
            .nx-payment-sheet .pay-details > summary > svg:first-child { color:#67408b; flex-shrink:0; }
            .nx-payment-sheet .pay-details > summary > svg:last-child { margin-left:auto; flex-shrink:0; }
            .nx-payment-sheet .pay-details[open] > summary > svg:last-child { transform:rotate(180deg); }
            .nx-payment-sheet .pay-code { display:block; width:100%; min-height:72px; max-height:140px; padding:10px; margin:0 0 12px; border:1px solid #d9d2dd; border-radius:8px; background:#faf9fb; color:#29232d; font: .8rem/1.5 monospace; resize:vertical; overflow-wrap:anywhere; }
            .nx-payment-sheet .pay-alternative { margin-top:18px; }
            .nx-payment-sheet .pay-footer { display:flex; align-items:flex-start; gap:7px; margin-top:16px; color:#554b5a; font-size:.78rem; line-height:1.5; }
            .nx-payment-sheet .pay-footer svg { flex-shrink:0; margin-top:2px; }
            .nx-payment-sheet .pay-feedback { margin:12px 0; padding:10px 12px; border-radius:8px; background:#f5f1f7; color:#493756; font-size:.85rem; line-height:1.5; overflow-wrap:anywhere; }
            .nx-payment-sheet .pay-error { background:#fff1f1; color:#991b1b; }
            .nx-payment-sheet .pay-includes { list-style:none; padding:0; margin:0 0 12px; }
            .nx-payment-sheet .pay-includes li { display:flex; align-items:flex-start; gap:8px; margin:6px 0; font-size:.85rem; line-height:1.5; color:#554b5a; }
            .nx-payment-sheet .pay-includes svg { flex-shrink:0; margin-top:3px; color:#087b57; }
          `}</style>
  );
}
