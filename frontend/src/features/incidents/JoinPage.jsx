import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { config } from '../../config';
import {
  LocationShareControl,
  ReportForm,
  btnStyle,
  formatAge,
  formatElapsed,
  inputStyle,
  mergeDronePositionIfNewer,
  mergeLocationIfNewer,
  upsertById,
} from './shared';
import { DronePanel } from './DronePanel';
import { SharedIncidentMap } from './SharedIncidentMap';

const pageStyle = {
  minHeight: '100vh',
  background: '#0f172a',
  color: '#f8fafc',
  fontFamily: 'system-ui, sans-serif',
  padding: '16px 12px',
};

const cardStyle = {
  maxWidth: 420,
  margin: '0 auto',
  background: '#1e293b',
  borderRadius: 12,
  padding: 18,
};

function makeRequestId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Phone-sized guest page: join by invite, see pinned emergency instructions until acknowledged,
 * submit and view live point reports with age, and recover state on reconnect.
 */
export function JoinPage() {
  const { token } = useParams();
  const [inviteInfo, setInviteInfo] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [team, setTeam] = useState('Fire');
  const [joined, setJoined] = useState(null);
  const [reports, setReports] = useState([]);
  const [shapes, setShapes] = useState([]);
  const [dronePositions, setDronePositions] = useState({});
  const [participantLocations, setParticipantLocations] = useState({});
  const [instructions, setInstructions] = useState([]);
  const [timeline, setTimeline] = useState([]);
  const [closed, setClosed] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const [socketObj, setSocketObj] = useState(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestIdRef = useRef(makeRequestId());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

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

  async function loadRecovery(incidentId, sessionToken) {
    const res = await fetch(`${config.apiUrl}/api/incidents/${incidentId}/recovery`, {
      headers: { authorization: `Bearer ${sessionToken}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    setReports(data.reports ?? []);
    if (Array.isArray(data.shapes)) {
      setShapes(data.shapes);
    }
    if (Array.isArray(data.locations)) {
      setParticipantLocations((prev) => {
        let next = prev;
        for (const loc of data.locations) next = mergeLocationIfNewer(next, loc);
        return next;
      });
    }
    setInstructions(data.instructions ?? []);
    setTimeline(data.timeline ?? []);
  }

  useEffect(() => {
    if (!joined?.sessionToken || !joined?.incident?.id) return undefined;
    const socket = io(`${config.apiUrl}/incidents`, {
      auth: { sessionToken: joined.sessionToken },
      transports: ['websocket'],
    });
    setSocketObj(socket);
    socket.on('connect', () => {
      setSocketConnected(true);
      void loadRecovery(joined.incident.id, joined.sessionToken);
    });
    socket.on('incident:telemetry', (msg) => {
      if (msg?.attribute === 'global_position' && msg.deviceId) {
        setDronePositions((prev) =>
          mergeDronePositionIfNewer(prev, msg.deviceId, msg.payload, msg.receivedAt ?? Date.now()),
        );
      }
    });
    socket.on('incident:location', (loc) => {
      setParticipantLocations((prev) => mergeLocationIfNewer(prev, loc));
    });
    socket.on('incident:shape', (shape) => {
      setShapes((prev) => upsertById(prev, shape));
      void loadRecovery(joined.incident.id, joined.sessionToken);
    });
    socket.on('incident:report', (report) => {
      setReports((prev) => upsertById(prev, report));
      void loadRecovery(joined.incident.id, joined.sessionToken);
    });
    socket.on('incident:instruction', (msg) => {
      setInstructions((prev) => upsertById(prev, msg));
      void loadRecovery(joined.incident.id, joined.sessionToken);
    });
    socket.on('incident:instruction_receipt', (rcpt) => {
      setInstructions((prev) =>
        prev.map((m) => {
          if (m.id !== rcpt.messageId) return m;
          return {
            ...m,
            receipts: (m.receipts ?? []).map((r) =>
              r.participantId === rcpt.participantId
                ? { ...r, deliveredAt: rcpt.deliveredAt, acknowledgedAt: rcpt.acknowledgedAt, status: rcpt.status }
                : r,
            ),
          };
        }),
      );
    });
    socket.on('incident:closed', () => {
      setClosed(true);
    });
    socket.on('disconnect', (reason) => {
      setSocketConnected(false);
      if (reason === 'io server disconnect') setClosed(true);
    });
    return () => {
      setSocketConnected(false);
      setSocketObj(null);
      socket.disconnect();
    };
  }, [joined?.sessionToken, joined?.incident?.id]);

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
          team,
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

  async function handleLeave() {
    if (!joined) return;
    setError('');
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${joined.incident.id}/leave`, {
        method: 'POST',
        headers: { authorization: `Bearer ${joined.sessionToken}` },
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? `leave failed (${res.status})`);
      }
      setClosed(true);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleAck(messageId) {
    if (!joined) return;
    setError('');
    try {
      const res = await fetch(
        `${config.apiUrl}/api/incidents/${joined.incident.id}/instructions/${messageId}/ack`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${joined.sessionToken}` },
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `ack failed (${res.status})`);
      setInstructions((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                receipts: (m.receipts ?? []).map((r) =>
                  r.participantId === joined.participant.id
                    ? { ...r, ...json.receipt, status: 'acknowledged' }
                    : r,
                ),
              }
            : m,
        ),
      );
    } catch (err) {
      setError(err.message);
    }
  }

  const unacked = joined
    ? instructions.filter((m) => {
        const mine = (m.receipts ?? []).find((r) => r.participantId === joined.participant.id);
        return mine && mine.status !== 'acknowledged';
      })
    : [];

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <h2 style={{ marginTop: 0, fontSize: 20 }}>Join Incident</h2>
        {error && <p style={{ color: '#f87171', margin: '0 0 12px' }}>{error}</p>}

        {closed ? (
          <p style={{ color: '#f87171' }}>This incident has been closed. Your access has ended.</p>
        ) : joined ? (
          <div>
            {unacked.map((m) => (
              <div
                key={m.id}
                style={{
                  position: 'sticky',
                  top: 8,
                  zIndex: 10,
                  background: '#991b1b',
                  border: '1px solid #f87171',
                  borderRadius: 10,
                  padding: 12,
                  marginBottom: 12,
                  // Switchable defect (BUG=A): clips banner on phone widths so Acknowledge is unreachable.
                  ...(import.meta.env.VITE_BUG === 'A' && window.innerWidth <= 500
                    ? { maxHeight: 36, overflow: 'hidden' }
                    : {}),
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: '#fecaca' }}>EMERGENCY INSTRUCTION</div>
                <div style={{ margin: '4px 0 8px', fontWeight: 600 }}>{m.body}</div>
                <button
                  type="button"
                  style={{ ...btnStyle, width: '100%', background: '#fef08a', color: '#422006' }}
                  onClick={() => handleAck(m.id)}
                >
                  Acknowledge
                </button>
              </div>
            ))}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <p style={{ color: '#4ade80', margin: 0, fontSize: 14 }}>
                <strong>{joined.incident?.name}</strong> ({joined.incident?.status ?? 'active'} ·{' '}
                {formatElapsed(joined.incident?.startedAt, joined.incident?.endedAt, nowMs)} ·{' '}
                {socketConnected ? 'Live' : 'Disconnected'}) · Joined as <strong>{joined.participant?.displayName}</strong>
                {joined.participant?.team ? ` (${joined.participant.team})` : ''}
              </p>
              <button
                type="button"
                style={{ ...btnStyle, background: '#475569', fontSize: 12, padding: '5px 10px' }}
                onClick={handleLeave}
              >
                Leave
              </button>
            </div>

            <SharedIncidentMap
              incidentId={joined.incident.id}
              sessionToken={joined.sessionToken}
              isOwner={false}
              dronePositions={dronePositions}
              reports={reports}
              shapes={shapes}
              participantLocations={participantLocations}
              socketConnected={socketConnected}
              height={220}
              onError={setError}
            />
            <LocationShareControl incidentId={joined.incident.id} sessionToken={joined.sessionToken} onError={setError} />
            <DronePanel
              incidentId={joined.incident.id}
              sessionToken={joined.sessionToken}
              socket={socketObj}
              socketConnected={socketConnected}
            />

            <h3 style={{ margin: '12px 0 6px', fontSize: 15 }}>Add Point Report</h3>
            <ReportForm incidentId={joined.incident.id} sessionToken={joined.sessionToken} onError={setError} />

            <h3 style={{ margin: '12px 0 6px', fontSize: 15 }}>Live Reports ({reports.length})</h3>
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 14px' }}>
              {reports.map((r) => (
                <li key={r.id} style={{ background: '#0f172a', borderRadius: 6, padding: '8px 10px', marginBottom: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <strong>{r.label}</strong>
                    <span style={{ fontSize: 12, color: '#cbd5e1' }}>{r.status}</span>
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8' }}>
                    {Number(r.latitude).toFixed(5)}, {Number(r.longitude).toFixed(5)} · {formatAge(r.createdAt, nowMs)}
                  </div>
                </li>
              ))}
            </ul>

            <h3 style={{ margin: '12px 0 6px', fontSize: 15 }}>Timeline ({timeline.length})</h3>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: 12, color: '#cbd5e1' }}>
              {timeline.map((ev) => (
                <li key={ev.id} style={{ padding: '3px 0', borderBottom: '1px solid #334155' }}>
                  #{ev.sequence} <strong>{ev.eventType}</strong> · {formatAge(ev.occurredAt, nowMs)}
                </li>
              ))}
            </ul>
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
            <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Team</label>
            <select style={inputStyle} value={team} onChange={(e) => setTeam(e.target.value)}>
              <option value="Fire">Fire</option>
              <option value="Medical">Medical</option>
              <option value="Police">Police</option>
              <option value="Utility">Utility</option>
            </select>
            <button style={{ ...btnStyle, width: '100%', background: '#22c55e', color: '#052e16' }} type="submit" disabled={busy}>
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
