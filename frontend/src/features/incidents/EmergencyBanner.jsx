import { TOKENS, baseButtonStyle } from './tokens';

/**
 * Pinned top banner for unacknowledged emergency instructions with a large Acknowledge button.
 */
export function EmergencyBanner({ instructions, onAck }) {
  if (!instructions?.length) return null;
  return (
    <div style={{ position: 'sticky', top: 62, zIndex: 18, padding: '8px 12px 0' }}>
      {instructions.map((m) => (
        <div
          key={m.id}
          role="alert"
          style={{
            background: TOKENS.dangerBg,
            border: `2px solid ${TOKENS.dangerBorder}`,
            borderRadius: TOKENS.radius,
            padding: 12,
            marginBottom: 8,
            boxShadow: '0 6px 18px rgba(0,0,0,0.4)',
            // Switchable defect (BUG=A): clips banner on phone widths so Acknowledge is unreachable.
            ...(import.meta.env.VITE_BUG === 'A' && window.innerWidth <= 500
              ? { maxHeight: 36, overflow: 'hidden' }
              : {}),
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.6, color: '#fecaca' }}>
            ▲ EMERGENCY INSTRUCTION
          </div>
          <div style={{ margin: '6px 0 10px', fontSize: 16, fontWeight: 700, color: '#fff' }}>
            {m.body}
          </div>
          <button
            type="button"
            className="inc-focus"
            onClick={() => onAck(m.id)}
            style={{
              ...baseButtonStyle,
              width: '100%',
              minHeight: 48,
              background: '#fef08a',
              color: '#422006',
              fontSize: 16,
              fontWeight: 700,
            }}
          >
            Acknowledge
          </button>
        </div>
      ))}
    </div>
  );
}
