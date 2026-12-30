import { StatusPill } from './StatusPill';
import { TOKENS, baseButtonStyle } from './tokens';

/**
 * Sticky top bar for incident pages showing name, running time, connection state, and Leave action.
 */
export function JoinTopBar({ incidentName, elapsed, connected, onLeave }) {
  return (
    <header
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 20,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        padding: '8px 12px',
        background: TOKENS.surface,
        borderBottom: `1px solid ${TOKENS.border}`,
      }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div
          style={{
            fontWeight: 700,
            fontSize: 15,
            color: TOKENS.text,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {incidentName}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
          <span style={{ fontSize: 12, color: TOKENS.textMuted, fontVariantNumeric: 'tabular-nums' }}>
            {elapsed}
          </span>
          <StatusPill state={connected ? 'Live' : 'Disconnected'} />
        </div>
      </div>
      {onLeave && (
        <button
          type="button"
          className="inc-focus"
          onClick={onLeave}
          style={{
            ...baseButtonStyle,
            background: '#334155',
            padding: '0 14px',
            fontSize: 14,
            flexShrink: 0,
          }}
        >
          Leave
        </button>
      )}
    </header>
  );
}
