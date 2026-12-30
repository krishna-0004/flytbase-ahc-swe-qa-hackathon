import { useEffect, useState } from 'react';
import { TOKENS, baseButtonStyle } from './tokens';

/**
 * Pinned top banner for unacknowledged emergency instructions.
 * Full card when at top; compacts to a one-line bar with Acknowledge on scroll.
 */
export function EmergencyBanner({ instructions, onAck }) {
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const onScroll = () => setCompact(window.scrollY > 40);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (!instructions?.length) return null;

  return (
    <div style={{ position: 'sticky', top: 60, zIndex: 18, padding: '6px 12px 0' }}>
      {instructions.map((m) => (
        <div
          key={m.id}
          role="alert"
          style={{
            background: TOKENS.dangerBg,
            border: `2px solid ${TOKENS.dangerBorder}`,
            borderRadius: TOKENS.radius,
            padding: compact ? '6px 10px' : 12,
            marginBottom: 8,
            boxShadow: '0 6px 18px rgba(0,0,0,0.4)',
            display: compact ? 'flex' : 'block',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            // Switchable defect (BUG=A): clips banner on phone widths so Acknowledge is unreachable.
            ...(import.meta.env.VITE_BUG === 'A' && window.innerWidth <= 500
              ? { maxHeight: 36, overflow: 'hidden' }
              : {}),
          }}
        >
          {compact ? (
            <>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: '#fff',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  flex: 1,
                }}
              >
                ▲ {m.body}
              </div>
              <button
                type="button"
                className="inc-focus"
                onClick={() => onAck(m.id)}
                style={{
                  ...baseButtonStyle,
                  minHeight: 44,
                  padding: '0 12px',
                  background: '#fef08a',
                  color: '#422006',
                  fontSize: 13,
                  fontWeight: 700,
                  flexShrink: 0,
                }}
              >
                Acknowledge
              </button>
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      ))}
    </div>
  );
}
