import { TOKENS } from './tokens';

const TABS = [
  { id: 'messages', label: 'Messages' },
  { id: 'report', label: 'Report' },
  { id: 'drone', label: 'Drone' },
  { id: 'timeline', label: 'Timeline' },
];

/**
 * Fixed bottom tab bar (>= 48px touch targets) with unread count badge on Messages.
 */
export function BottomTabs({ activeTab, onChange, unreadCount = 0 }) {
  return (
    <nav
      aria-label="Incident sections"
      style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 25,
        display: 'grid',
        gridTemplateColumns: 'repeat(4, 1fr)',
        background: TOKENS.surface,
        borderTop: `1px solid ${TOKENS.border}`,
      }}
    >
      {TABS.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            className="inc-focus"
            onClick={() => onChange(tab.id)}
            aria-current={active ? 'page' : undefined}
            style={{
              position: 'relative',
              minHeight: 52,
              border: 'none',
              background: active ? '#1e293b' : 'transparent',
              color: active ? '#93c5fd' : TOKENS.textMuted,
              fontWeight: active ? 700 : 500,
              fontSize: 13,
              cursor: 'pointer',
              borderTop: active ? '2px solid #60a5fa' : '2px solid transparent',
            }}
          >
            {tab.label}
            {tab.id === 'messages' && unreadCount > 0 && (
              <span
                aria-label={`${unreadCount} unread`}
                style={{
                  position: 'absolute',
                  top: 6,
                  right: 10,
                  minWidth: 18,
                  height: 18,
                  padding: '0 5px',
                  borderRadius: 999,
                  background: TOKENS.danger,
                  color: '#fff',
                  fontSize: 11,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {unreadCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
