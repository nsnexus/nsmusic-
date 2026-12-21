'use client';

import PixQrCode from '@/components/PixQrCode';
import { buildAudioProxySrc } from '@/lib/audioProxy';

const BADGE_STYLES = {
  default: { background: '#f2eaf8', color: '#67408b', border: '1px solid #e1d2ee' },
  success: { background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' },
  progress: { background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a' },
  error: { background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' },
};

export const GEN_BTN_PRIMARY = {
  width: '100%',
  minHeight: '50px',
  padding: '13px 22px',
  borderRadius: '14px',
  border: 'none',
  background: '#67408b',
  color: '#ffffff',
  fontWeight: 700,
  fontSize: '0.98rem',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
  textDecoration: 'none',
  boxShadow: '0 4px 14px rgba(103, 64, 139, 0.24)',
};

export const GEN_BTN_SUCCESS = {
  ...GEN_BTN_PRIMARY,
  background: '#059669',
  boxShadow: '0 4px 14px rgba(5, 150, 105, 0.24)',
};

export const GEN_BTN_SECONDARY = {
  width: '100%',
  minHeight: '46px',
  padding: '11px 18px',
  borderRadius: '14px',
  border: '1.5px solid #d9d0db',
  background: '#ffffff',
  color: '#29232d',
  fontWeight: 600,
  fontSize: '0.92rem',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
  textDecoration: 'none',
};

/**
 * Moldura única para todas as telas de geração (Vídeo, Playback e Karaokê).
 */
export function GenerationCard({ badge, badgeTone = 'default', title, subtitle, children }) {
  const tone = BADGE_STYLES[badgeTone] || BADGE_STYLES.default;
  return (
    <section
      style={{
        maxWidth: '720px',
        margin: '0 auto',
        background: '#ffffff',
        border: '1px solid #e7e0e8',
        borderRadius: '22px',
        padding: '24px',
        color: '#29232d',
        boxShadow: '0 8px 28px rgba(41, 35, 45, 0.05)',
        boxSizing: 'border-box',
        width: '100%',
      }}
    >
      {(badge || title || subtitle) && (
        <header style={{ marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid #f0eaf2' }}>
          {badge && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 12px',
                borderRadius: '999px',
                fontSize: '0.76rem',
                fontWeight: 700,
                letterSpacing: '0.02em',
                marginBottom: '10px',
                ...tone,
              }}
            >
              {badge}
            </span>
          )}
          {title && (
            <h2
              style={{
                margin: '0 0 6px',
                fontSize: '1.35rem',
                lineHeight: 1.25,
                fontWeight: 800,
                color: '#29232d',
              }}
            >
              {title}
            </h2>
          )}
          {subtitle && (
            <p style={{ margin: 0, fontSize: '0.92rem', color: '#4e4653', lineHeight: 1.55 }}>
              {subtitle}
            </p>
          )}
        </header>
      )}
      {children}
    </section>
  );
}

/**
 * Seletor único de versão da música. Só aparece quando o pedido tem mais de 1 faixa.
 */
export function GenerationTrackPicker({
  tracks = [],
  selectedIndex = 0,
  onSelect,
  disabled = false,
  name = 'generation-track',
  proxied = false,
  label = 'Escolha qual versão da música usar',
}) {
  if (!Array.isArray(tracks) || tracks.length <= 1) return null;

  return (
    <fieldset
      style={{
        border: 0,
        padding: 0,
        margin: '0 0 20px',
        minWidth: 0,
      }}
    >
      <legend
        style={{
          fontSize: '0.9rem',
          fontWeight: 700,
          color: '#29232d',
          marginBottom: '10px',
          padding: 0,
        }}
      >
        {label}
      </legend>
      <div style={{ display: 'grid', gap: '10px' }}>
        {tracks.map((src, idx) => {
          const active = selectedIndex === idx;
          return (
            <label
              key={`${name}-${idx}`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                padding: '12px 14px',
                borderRadius: '14px',
                border: active ? '2px solid #67408b' : '1px solid #e7e0e8',
                background: active ? '#faf6fc' : '#fdfcfe',
                cursor: disabled ? 'default' : 'pointer',
                opacity: disabled ? 0.7 : 1,
                transition: 'border-color 0.15s ease, background 0.15s ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <input
                    type="radio"
                    name={name}
                    checked={active}
                    disabled={disabled}
                    onChange={() => onSelect(idx)}
                    style={{ width: '18px', height: '18px', accentColor: '#67408b', margin: 0 }}
                  />
                  <span style={{ fontSize: '0.94rem', fontWeight: 700, color: '#29232d' }}>
                    Versão {idx + 1}
                  </span>
                </div>
                {active && (
                  <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#67408b' }}>
                    Selecionada
                  </span>
                )}
              </div>
              {src && (
                <audio
                  controls
                  preload="none"
                  src={proxied ? src : buildAudioProxySrc(src)}
                  aria-label={`Ouvir versão ${idx + 1}`}
                  style={{ width: '100%', height: '38px', display: 'block' }}
                />
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * Estado único de geração em andamento (com barra clara e orientação de tempo).
 */
export function GenerationProgressBox({
  title,
  description,
  noteTitle,
  noteText,
  progress = null,
  phaseText = '',
  onCheckNow = null,
  checking = false,
  onCancel = null,
  cancelLabel = 'Cancelar e tentar novamente',
}) {
  const hasPercent = typeof progress === 'number' && Number.isFinite(progress);
  const clamped = hasPercent ? Math.max(5, Math.min(99, Math.round(progress))) : null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        background: '#faf6fc',
        border: '1px solid #e1d2ee',
        borderRadius: '18px',
        padding: '24px 20px',
        textAlign: 'center',
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: '48px',
          height: '48px',
          borderRadius: '50%',
          margin: '0 auto 14px',
          border: '4px solid #e1d2ee',
          borderTopColor: '#67408b',
          animation: 'spin 1s linear infinite',
        }}
      />

      <h3 style={{ margin: '0 0 6px', fontSize: '1.15rem', fontWeight: 800, color: '#29232d' }}>
        {title}
      </h3>
      {description && (
        <p style={{ margin: '0 auto 16px', maxWidth: '460px', fontSize: '0.9rem', color: '#4e4653', lineHeight: 1.5 }}>
          {description}
        </p>
      )}

      {hasPercent && (
        <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#67408b', marginBottom: '8px' }}>
          {clamped}%
        </div>
      )}

      <div
        aria-hidden="true"
        style={{
          width: '100%',
          maxWidth: '420px',
          height: '10px',
          borderRadius: '999px',
          background: '#e7e0e8',
          margin: '0 auto 10px',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: hasPercent ? `${clamped}%` : '45%',
            height: '100%',
            borderRadius: '999px',
            background: 'linear-gradient(90deg, #67408b, #a855f7)',
            transition: 'width 0.4s ease',
            animation: hasPercent ? undefined : 'pulse 1.6s ease-in-out infinite',
          }}
        />
      </div>

      {phaseText && (
        <p style={{ margin: '0 0 16px', fontSize: '0.86rem', fontWeight: 600, color: '#67408b' }}>
          {phaseText}
        </p>
      )}

      {(noteTitle || noteText) && (
        <div
          style={{
            marginTop: '14px',
            padding: '14px 16px',
            borderRadius: '14px',
            background: '#ffffff',
            border: '1px solid #e7e0e8',
            textAlign: 'left',
          }}
        >
          {noteTitle && (
            <strong style={{ display: 'block', fontSize: '0.9rem', color: '#29232d', marginBottom: '4px' }}>
              {noteTitle}
            </strong>
          )}
          {noteText && (
            <p style={{ margin: 0, fontSize: '0.85rem', color: '#4e4653', lineHeight: 1.5 }}>
              {noteText}
            </p>
          )}
        </div>
      )}

      {(onCheckNow || onCancel) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '16px' }}>
          {onCheckNow && (
            <button
              type="button"
              onClick={onCheckNow}
              disabled={checking}
              style={GEN_BTN_SECONDARY}
            >
              {checking ? 'Verificando…' : 'Verificar se já ficou pronto'}
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              style={{
                background: 'transparent',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                padding: '10px 16px',
                borderRadius: '12px',
                fontSize: '0.85rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {cancelLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Caixa de erro padronizada com retentativa e suporte.
 */
export function GenerationErrorBox({ message, onRetry = null, retryLabel = 'Tentar novamente', supportHref = '' }) {
  if (!message && !onRetry) return null;
  return (
    <div
      role="alert"
      style={{
        background: '#fef2f2',
        border: '1px solid #fecaca',
        borderRadius: '14px',
        padding: '14px 16px',
        marginBottom: '16px',
        color: '#991b1b',
        fontSize: '0.88rem',
        lineHeight: 1.5,
      }}
    >
      {message && <p style={{ margin: 0, fontWeight: 600 }}>{message}</p>}
      {(onRetry || supportHref) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '12px', alignItems: 'center' }}>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              style={{
                padding: '9px 16px',
                borderRadius: '10px',
                border: 'none',
                background: '#67408b',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.86rem',
                cursor: 'pointer',
              }}
            >
              {retryLabel}
            </button>
          )}
          {supportHref && (
            <a
              href={supportHref}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#047857', fontWeight: 700, fontSize: '0.85rem', textDecoration: 'underline' }}
            >
              Falar com o suporte no WhatsApp
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Oferta + PIX padronizada para add-ons (Playback e Karaokê).
 */
export function GenerationPixOffer({
  price,
  oldPrice = '',
  ctaLabel,
  description,
  features = [],
  loading = false,
  error = '',
  pixCode = '',
  pixCopied = false,
  onCopyPix,
  onGeneratePix,
  pollingTimedOut = false,
  supportHref = '',
  pixTextareaId = 'pix-copia-cola-addon',
  children = null,
}) {
  return (
    <div>
      {description && (
        <p style={{ margin: '0 0 16px', fontSize: '0.94rem', color: '#4e4653', lineHeight: 1.6 }}>
          {description}
        </p>
      )}

      {features.length > 0 && (
        <ul
          style={{
            listStyle: 'none',
            padding: 0,
            margin: '0 0 18px',
            display: 'grid',
            gap: '8px',
          }}
        >
          {features.map((item) => (
            <li
              key={item}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '0.9rem',
                color: '#29232d',
              }}
            >
              <span aria-hidden="true" style={{ color: '#059669', fontWeight: 800 }}>✓</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )}

      {children}

      {!pixCode ? (
        <div
          style={{
            background: '#faf8f5',
            border: '1px solid #e7e0e8',
            borderRadius: '16px',
            padding: '18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#4e4653', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Pagamento único
            </span>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
              {oldPrice && (
                <span style={{ fontSize: '0.88rem', color: '#7d7281', textDecoration: 'line-through' }}>
                  {oldPrice}
                </span>
              )}
              <strong style={{ fontSize: '1.55rem', fontWeight: 800, color: '#059669' }}>
                {price}
              </strong>
            </div>
          </div>

          {error && <GenerationErrorBox message={error} />}

          <button
            type="button"
            onClick={onGeneratePix}
            disabled={loading}
            style={{ ...GEN_BTN_PRIMARY, opacity: loading ? 0.7 : 1 }}
          >
            {loading ? 'Gerando PIX…' : ctaLabel}
          </button>
        </div>
      ) : (
        <div
          style={{
            background: '#faf8f5',
            border: '1px solid #e7e0e8',
            borderRadius: '16px',
            padding: '20px',
            textAlign: 'center',
          }}
        >
          <h3 style={{ margin: '0 0 6px', fontSize: '1.08rem', fontWeight: 800, color: '#29232d' }}>
            Pague {price} via PIX para liberar
          </h3>
          <p style={{ margin: '0 0 16px', fontSize: '0.86rem', color: '#4e4653' }}>
            Escaneie o QR Code ou copie o código abaixo no aplicativo do seu banco.
          </p>

          <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'center' }}>
            <PixQrCode payload={pixCode} size={190} label={`QR Code PIX ${price}`} />
          </div>

          <button type="button" onClick={onCopyPix} style={GEN_BTN_SUCCESS}>
            {pixCopied ? 'Código PIX copiado!' : `Copiar código PIX (${price})`}
          </button>

          <div style={{ marginTop: '14px', textAlign: 'left' }}>
            <label
              htmlFor={pixTextareaId}
              style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#4e4653', marginBottom: '6px' }}
            >
              PIX Copia e Cola
            </label>
            <textarea
              id={pixTextareaId}
              readOnly
              value={pixCode}
              onClick={onCopyPix}
              style={{
                width: '100%',
                height: '62px',
                background: '#ffffff',
                color: '#29232d',
                border: '1px solid #cfc5d1',
                borderRadius: '10px',
                padding: '10px',
                fontSize: '0.75rem',
                fontFamily: 'monospace',
                resize: 'none',
                cursor: 'pointer',
              }}
            />
          </div>

          <p role="status" style={{ margin: '12px 0 0', fontSize: '0.84rem', color: '#4e4653' }}>
            {pollingTimedOut
              ? 'A confirmação ainda não chegou. Se já pagou, atualize a página em alguns instantes.'
              : 'Aguardando confirmação do pagamento. A liberação acontece automaticamente.'}
          </p>

          {pollingTimedOut && supportHref && (
            <p style={{ margin: '8px 0 0' }}>
              <a
                href={supportHref}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#047857', fontWeight: 700, fontSize: '0.85rem', textDecoration: 'underline' }}
              >
                Já paguei — falar com o suporte no WhatsApp
              </a>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
