import { TOKENS } from './tokens';

const STATE_STYLE = {
  Live: { icon: '●', color: '#86efac', bg: 'rgba(34, 197, 94, 0.16)' },
  Delayed: { icon: '◐', color: '#fde68a', bg: 'rgba(245, 158, 11, 0.18)' },
  Stale: { icon: '◌', color: '#fdba74', bg: 'rgba(249, 115, 22, 0.18)' },
  Disconnected: { icon: '✕', color: '#fca5a5', bg: 'rgba(220, 38, 38, 0.2)' },
  Closed: { icon: '■', color: '#cbd5e1', bg: 'rgba(100, 116, 139, 0.25)' },
  Unavailable: { icon: '○', color: '#cbd5e1', bg: 'rgba(148, 163, 184, 0.16)' },
};

/**
 * Accessible status badge communicating state with symbol + text (never colour alone).
 */
export function StatusPill({ state, ageText }) {
  const s = STATE_STYLE[state] ?? STATE_STYLE.Unavailable;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '3px 8px',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 600,
        color: s.color,
        background: s.bg,
        border: `1px solid ${TOKENS.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      <span aria-hidden="true">{s.icon}</span>
      <span>{state}</span>
      {ageText && <span style={{ color: '#cbd5e1', fontWeight: 400 }}>{ageText}</span>}
    </span>
  );
}
