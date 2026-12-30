/**
 * Shared design tokens for incident UI (reusable by /join and /operator).
 * Every interactive target enforces >= 44px height for touch ergonomics.
 */
export const TOKENS = {
  bg: '#0b1220',
  surface: '#162032',
  surfaceAlt: '#0f172a',
  border: '#2d3c56',
  text: '#f8fafc',
  textMuted: '#94a3b8',
  primary: '#2563eb',
  success: '#22c55e',
  successText: '#86efac',
  warning: '#f59e0b',
  warningText: '#fde68a',
  danger: '#dc2626',
  dangerBg: '#7f1d1d',
  dangerBorder: '#f87171',
  radius: 10,
  tapMin: 44,
};

export const baseInputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  minHeight: TOKENS.tapMin,
  padding: '10px 12px',
  borderRadius: 8,
  border: `1px solid ${TOKENS.border}`,
  background: TOKENS.surfaceAlt,
  color: TOKENS.text,
  fontSize: 15,
};

export const baseButtonStyle = {
  minHeight: TOKENS.tapMin,
  padding: '10px 16px',
  borderRadius: 8,
  border: 'none',
  background: TOKENS.primary,
  color: '#fff',
  fontWeight: 600,
  fontSize: 15,
  cursor: 'pointer',
};

export const FOCUS_RING_CSS = `
  .inc-focus:focus-visible {
    outline: 3px solid #93c5fd;
    outline-offset: 2px;
  }
`;
