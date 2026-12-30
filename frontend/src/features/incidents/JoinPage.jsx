import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { config } from '../../config';

const pageStyle = {
  minHeight: '100vh',
  background: '#0f172a',
  color: '#f8fafc',
  fontFamily: 'system-ui, sans-serif',
  padding: '20px 14px',
};

const cardStyle = {
  maxWidth: 420,
  margin: '0 auto',
  background: '#1e293b',
  borderRadius: 12,
  padding: 20,
};

const inputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '12px',
  borderRadius: 8,
  border: '1px solid #334155',
  background: '#0f172a',
  color: '#f8fafc',
  marginBottom: 12,
  fontSize: 16,
};

const btnStyle = {
  width: '100%',
  padding: '12px',
  borderRadius: 8,
  border: 'none',
  background: '#22c55e',
  color: '#052e16',
  fontWeight: 700,
  cursor: 'pointer',
  fontSize: 16,
};

function makeRequestId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Phone-sized guest join page for an incident invitation link.
 */
export function JoinPage() {
  const { token } = useParams();
  const [inviteInfo, setInviteInfo] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [joined, setJoined] = useState(null);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestIdRef = useRef(makeRequestId());

  useEffect(() => {
    if (!token) return;
    fetch(`${config.apiUrl}/api/invitations/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? `invalid invite (${res.status})`);
        setInviteInfo(json);
      })
      .catch((err) => setError(err.message));
  }, [token]);

  useEffect(() => {
    if (!joined?.sessionToken) return undefined;
    const socket = io(`${config.apiUrl}/incidents`, {
      auth: { sessionToken: joined.sessionToken },
      transports: ['websocket'],
    });
    socket.on('incident:closed', () => {
      setClosed(true);
    });
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') setClosed(true);
    });
    return () => {
      socket.disconnect();
    };
  }, [joined?.sessionToken]);

  async function handleJoin(e) {
    e.preventDefault();
    if (!token || !displayName.trim()) return;
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`${config.apiUrl}/api/invitations/${encodeURIComponent(token)}/join`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          displayName: displayName.trim(),
          requestId: requestIdRef.current,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `join failed (${res.status})`);
      setJoined(json);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <h2 style={{ marginTop: 0, fontSize: 20 }}>Join Incident</h2>
        {error && <p style={{ color: '#f87171', margin: '0 0 12px' }}>{error}</p>}

        {closed ? (
          <p style={{ color: '#f87171' }}>This incident has been closed. Your access has ended.</p>
        ) : joined ? (
          <div>
            <p style={{ color: '#4ade80', marginTop: 0 }}>
              Joined <strong>{joined.incident?.name}</strong> as <strong>{joined.participant?.displayName}</strong>.
            </p>
            <p style={{ color: '#94a3b8', fontSize: 14 }}>Stay on this page while the incident is active.</p>
          </div>
        ) : inviteInfo ? (
          <form onSubmit={handleJoin}>
            <p style={{ marginTop: 0, color: '#cbd5e1', fontSize: 14 }}>
              Incident: <strong>{inviteInfo.incidentName}</strong>
            </p>
            <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Your name</label>
            <input
              style={inputStyle}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Enter your name"
              required
            />
            <button style={btnStyle} type="submit" disabled={busy}>
              {busy ? 'Joining…' : 'Join incident'}
            </button>
          </form>
        ) : (
          !error && <p style={{ color: '#94a3b8' }}>Checking invitation…</p>
        )}
      </div>
    </div>
  );
}
