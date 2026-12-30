import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { config } from '../../config';

const pageStyle = {
  minHeight: '100vh',
  background: '#0f172a',
  color: '#f8fafc',
  fontFamily: 'system-ui, sans-serif',
  padding: '24px 16px',
};

const cardStyle = {
  maxWidth: 520,
  margin: '0 auto',
  background: '#1e293b',
  borderRadius: 12,
  padding: 20,
  boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
};

const inputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '10px 12px',
  borderRadius: 8,
  border: '1px solid #334155',
  background: '#0f172a',
  color: '#f8fafc',
  marginBottom: 12,
  fontSize: 15,
};

const btnStyle = {
  padding: '10px 16px',
  borderRadius: 8,
  border: 'none',
  background: '#3b82f6',
  color: '#fff',
  fontWeight: 600,
  cursor: 'pointer',
  fontSize: 15,
};

/**
 * Operator page to create an incident, share the guest invite link, watch the live roster, and close it.
 */
export function OperatorPage() {
  const [name, setName] = useState('');
  const [operatorKey, setOperatorKey] = useState('operator-secret');
  const [incident, setIncident] = useState(null);
  const [sessionToken, setSessionToken] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [participants, setParticipants] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!incident || !sessionToken || incident.status !== 'active') return undefined;
    const socket = io(`${config.apiUrl}/incidents`, {
      auth: { sessionToken },
      transports: ['websocket'],
    });
    socket.on('incident:roster', (msg) => {
      if (msg?.incidentId === incident.id && Array.isArray(msg.participants)) {
        setParticipants(msg.participants);
      }
    });
    socket.on('incident:closed', () => {
      setIncident((prev) => (prev ? { ...prev, status: 'closed' } : prev));
    });
    return () => {
      socket.disconnect();
    };
  }, [incident?.id, incident?.status, sessionToken]);

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-operator-key': operatorKey,
        },
        body: JSON.stringify({ name: name.trim() || 'Live Incident' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `failed (${res.status})`);
      setIncident(json.incident);
      setSessionToken(json.ownerSessionToken);
      setInviteToken(json.inviteToken);
      setParticipants([json.owner]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleClose() {
    if (!incident) return;
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${incident.id}/close`, {
        method: 'POST',
        headers: { authorization: `Bearer ${sessionToken}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `failed (${res.status})`);
      setIncident(json.incident);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const inviteUrl = inviteToken ? `${window.location.origin}/join/${inviteToken}` : '';

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <h2 style={{ marginTop: 0 }}>Operator — Incident Control</h2>
        {error && <p style={{ color: '#f87171', margin: '0 0 12px' }}>{error}</p>}

        {!incident ? (
          <form onSubmit={handleCreate}>
            <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Incident name</label>
            <input
              style={inputStyle}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Warehouse Search"
              required
            />
            <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Operator key</label>
            <input
              style={inputStyle}
              type="password"
              value={operatorKey}
              onChange={(e) => setOperatorKey(e.target.value)}
              required
            />
            <button style={btnStyle} type="submit" disabled={busy}>
              {busy ? 'Creating…' : 'Create incident'}
            </button>
          </form>
        ) : (
          <div>
            <p style={{ margin: '0 0 8px' }}>
              <strong>{incident.name}</strong> —{' '}
              <span style={{ color: incident.status === 'active' ? '#4ade80' : '#f87171' }}>
                {incident.status}
              </span>
            </p>
            {incident.status === 'active' && (
              <div style={{ marginBottom: 16 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4 }}>Guest invite link</label>
                <input style={inputStyle} readOnly value={inviteUrl} onFocus={(e) => e.target.select()} />
              </div>
            )}
            <h3 style={{ margin: '12px 0 8px', fontSize: 16 }}>Roster ({participants.length})</h3>
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 16px' }}>
              {participants.map((p) => (
                <li
                  key={p.id}
                  style={{
                    padding: '8px 10px',
                    background: '#0f172a',
                    borderRadius: 6,
                    marginBottom: 6,
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>{p.displayName}</span>
                  <span style={{ color: '#94a3b8', fontSize: 13 }}>{p.assignedRole}</span>
                </li>
              ))}
            </ul>
            {incident.status === 'active' && (
              <button
                style={{ ...btnStyle, background: '#dc2626' }}
                type="button"
                onClick={handleClose}
                disabled={busy}
              >
                {busy ? 'Closing…' : 'Close incident'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
