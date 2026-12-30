import { useEffect, useRef, useState } from 'react';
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
  padding: '24px 16px',
};

const cardStyle = {
  maxWidth: 640,
  margin: '0 auto',
  background: '#1e293b',
  borderRadius: 12,
  padding: 20,
  boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
};

/**
 * Operator page to create an incident, share the invite link, view live roster/reports,
 * send emergency instructions with Pending/Delivered/Acknowledged receipts, view timeline, and close.
 */
export function OperatorPage() {
  const [name, setName] = useState('');
  const [operatorKey, setOperatorKey] = useState('operator-secret');
  const [incident, setIncident] = useState(null);
  const [sessionToken, setSessionToken] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [participants, setParticipants] = useState([]);
  const [reports, setReports] = useState([]);
  const [shapes, setShapes] = useState([]);
  const [dronePositions, setDronePositions] = useState({});
  const [participantLocations, setParticipantLocations] = useState({});
  const [instructions, setInstructions] = useState([]);
  const [timeline, setTimeline] = useState([]);
  const [instructionBody, setInstructionBody] = useState('');
  const [msgPriority, setMsgPriority] = useState('emergency');
  const [audienceType, setAudienceType] = useState('all');
  const [audienceTarget, setAudienceTarget] = useState('Fire');
  const [nowMs, setNowMs] = useState(Date.now());
  const [review, setReview] = useState(null);
  const [socketObj, setSocketObj] = useState(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const rosterVersionRef = useRef(0);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  async function loadRecovery(incidentId, token) {
    const rosterVersionBefore = rosterVersionRef.current;
    const res = await fetch(`${config.apiUrl}/api/incidents/${incidentId}/recovery`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    // Ignore stale participant snapshots if a live incident:roster update arrived in flight.
    if (rosterVersionRef.current === rosterVersionBefore) {
      setParticipants(data.participants ?? []);
    }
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
    if (!incident || !sessionToken || incident.status !== 'active') return undefined;
    const socket = io(`${config.apiUrl}/incidents`, {
      auth: { sessionToken },
      transports: ['websocket'],
    });
    setSocketObj(socket);
    socket.on('connect', () => {
      setSocketConnected(true);
      void loadRecovery(incident.id, sessionToken);
    });
    socket.on('disconnect', () => setSocketConnected(false));
    socket.on('incident:roster', (msg) => {
      if (msg?.incidentId === incident.id && Array.isArray(msg.participants)) {
        rosterVersionRef.current += 1;
        setParticipants(msg.participants);
      }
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
      void loadRecovery(incident.id, sessionToken);
    });
    socket.on('incident:report', (report) => {
      setReports((prev) => upsertById(prev, report));
      void loadRecovery(incident.id, sessionToken);
    });
    socket.on('incident:instruction', (msg) => {
      setInstructions((prev) => upsertById(prev, msg));
      void loadRecovery(incident.id, sessionToken);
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
      if (rcpt.status === 'acknowledged') void loadRecovery(incident.id, sessionToken);
    });
    socket.on('incident:closed', () => {
      setIncident((prev) => (prev ? { ...prev, status: 'closed' } : prev));
    });
    return () => {
      setSocketConnected(false);
      setSocketObj(null);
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

  async function handleSendInstruction(e) {
    e.preventDefault();
    if (!incident || !instructionBody.trim()) return;
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${incident.id}/instructions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          body: instructionBody.trim(),
          priority: msgPriority,
          audienceType,
          audienceTargetId: audienceType === 'all' ? null : audienceTarget,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `failed (${res.status})`);
      setInstructionBody('');
      setInstructions((prev) => upsertById(prev, json.instruction));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadReview() {
    if (!incident) return;
    setError('');
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${incident.id}/review`, {
        headers: { 'x-operator-key': operatorKey },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `review failed (${res.status})`);
      setReview(json);
    } catch (err) {
      setError(err.message);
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
              </span>{' '}
              <span style={{ color: '#94a3b8', fontSize: 13 }}>
                · {formatElapsed(incident.startedAt, incident.endedAt, nowMs)} ·{' '}
                {socketConnected ? 'Live' : 'Disconnected'}
              </span>
            </p>
            {incident.status === 'active' && (
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4 }}>Guest invite link</label>
                <input style={inputStyle} readOnly value={inviteUrl} onFocus={(e) => e.target.select()} />
              </div>
            )}

            <h3 style={{ margin: '12px 0 6px', fontSize: 16 }}>Roster ({participants.length})</h3>
            {incident.status === 'active' && (
              <>
                <SharedIncidentMap
                  incidentId={incident.id}
                  sessionToken={sessionToken}
                  isOwner
                  dronePositions={dronePositions}
                  reports={reports}
                  shapes={shapes}
                  participantLocations={participantLocations}
                  socketConnected={socketConnected}
                  height={260}
                  onError={setError}
                />
                <LocationShareControl incidentId={incident.id} sessionToken={sessionToken} onError={setError} />
                <DronePanel
                  incidentId={incident.id}
                  sessionToken={sessionToken}
                  socket={socketObj}
                  socketConnected={socketConnected}
                />
              </>
            )}
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 14px' }}>
              {participants.map((p) => (
                <li
                  key={p.id}
                  style={{
                    padding: '6px 10px',
                    background: '#0f172a',
                    borderRadius: 6,
                    marginBottom: 4,
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>{p.displayName}{p.team ? ` (${p.team})` : ''}</span>
                  <span style={{ color: '#94a3b8', fontSize: 13 }}>
                    {p.leftAt ? 'left' : p.assignedRole}
                  </span>
                </li>
              ))}
            </ul>

            {incident.status === 'active' && (
              <>
                <h3 style={{ margin: '14px 0 6px', fontSize: 16 }}>Emergency Instruction</h3>
                <form onSubmit={handleSendInstruction} style={{ marginBottom: 14 }}>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                    <select style={{ ...inputStyle, marginBottom: 0, flex: 1 }} value={msgPriority} onChange={(e) => setMsgPriority(e.target.value)}>
                      <option value="emergency">Emergency</option>
                      <option value="normal">Normal</option>
                    </select>
                    <select style={{ ...inputStyle, marginBottom: 0, flex: 1 }} value={audienceType} onChange={(e) => setAudienceType(e.target.value)}>
                      <option value="all">Everyone</option>
                      <option value="team">Team</option>
                      <option value="person">Person</option>
                    </select>
                    {audienceType === 'team' && (
                      <select style={{ ...inputStyle, marginBottom: 0, flex: 1 }} value={audienceTarget} onChange={(e) => setAudienceTarget(e.target.value)}>
                        <option value="Fire">Fire</option>
                        <option value="Medical">Medical</option>
                        <option value="Police">Police</option>
                        <option value="Utility">Utility</option>
                      </select>
                    )}
                    {audienceType === 'person' && (
                      <select style={{ ...inputStyle, marginBottom: 0, flex: 1 }} value={audienceTarget} onChange={(e) => setAudienceTarget(e.target.value)}>
                        {participants.map((p) => (
                          <option key={p.id} value={p.id}>{p.displayName}</option>
                        ))}
                      </select>
                    )}
                  </div>
                  <input
                    style={inputStyle}
                    value={instructionBody}
                    onChange={(e) => setInstructionBody(e.target.value)}
                    placeholder="e.g. Clear north gate immediately"
                    required
                  />
                  <button style={{ ...btnStyle, background: '#ea580c' }} type="submit" disabled={busy}>
                    Send to everyone
                  </button>
                </form>
              </>
            )}

            <h3 style={{ margin: '14px 0 6px', fontSize: 16 }}>Instructions ({instructions.length})</h3>
            {instructions.length === 0 ? (
              <p style={{ color: '#94a3b8', fontSize: 13, marginTop: 0 }}>None sent yet.</p>
            ) : (
              instructions.map((m) => (
                <div key={m.id} style={{ background: '#0f172a', borderRadius: 8, padding: 10, marginBottom: 8 }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{m.body}</div>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
                    Sent {formatAge(m.createdAt, nowMs)}
                  </div>
                  {(m.receipts ?? []).map((r) => (
                    <div
                      key={r.participantId}
                      style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '2px 0' }}
                    >
                      <span>{r.displayName}</span>
                      <span
                        style={{
                          textTransform: 'capitalize',
                          color:
                            r.status === 'acknowledged'
                              ? '#4ade80'
                              : r.status === 'delivered'
                                ? '#38bdf8'
                                : '#facc15',
                        }}
                      >
                        {r.status}
                      </span>
                    </div>
                  ))}
                </div>
              ))
            )}

            <h3 style={{ margin: '14px 0 6px', fontSize: 16 }}>Point Reports ({reports.length})</h3>
            {incident.status === 'active' && (
              <ReportForm incidentId={incident.id} sessionToken={sessionToken} onError={setError} />
            )}
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 14px' }}>
              {reports.map((r) => (
                <li key={r.id} style={{ background: '#0f172a', borderRadius: 6, padding: '8px 10px', marginBottom: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <strong>{r.label}</strong>
                    <span style={{ fontSize: 12, color: '#cbd5e1' }}>{r.status}</span>
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8' }}>
                    {Number(r.latitude).toFixed(5)}, {Number(r.longitude).toFixed(5)} · {r.authorName} ·{' '}
                    {formatAge(r.createdAt, nowMs)}
                  </div>
                </li>
              ))}
            </ul>

            <h3 style={{ margin: '14px 0 6px', fontSize: 16 }}>Timeline ({timeline.length})</h3>
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 16px', fontSize: 12, color: '#cbd5e1' }}>
              {timeline.map((ev) => (
                <li key={ev.id} style={{ padding: '3px 0', borderBottom: '1px solid #334155' }}>
                  #{ev.sequence} <strong>{ev.eventType}</strong> · {formatAge(ev.occurredAt, nowMs)}
                </li>
              ))}
            </ul>

            {incident.status === 'active' ? (
              <button
                style={{ ...btnStyle, background: '#dc2626' }}
                type="button"
                onClick={handleClose}
                disabled={busy}
              >
                {busy ? 'Closing…' : 'Close incident'}
              </button>
            ) : (
              <div>
                <button
                  style={{ ...btnStyle, background: '#475569', marginBottom: 12 }}
                  type="button"
                  onClick={handleLoadReview}
                >
                  Load read-only review
                </button>
                {review && (
                  <div style={{ background: '#0f172a', borderRadius: 8, padding: 12, fontSize: 12 }}>
                    <h4 style={{ margin: '0 0 8px' }}>Closed Incident Review (Read-Only)</h4>
                    <div>Attendance: {review.attendance?.length ?? 0}</div>
                    <div>Reports: {review.reports?.length ?? 0}</div>
                    <div>Instructions: {review.instructions?.length ?? 0}</div>
                    <div>Location history: {review.locationHistory?.length ?? 0}</div>
                    <div>Telemetry samples: {review.telemetrySamples?.length ?? 0}</div>
                    <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
                      {(review.timeline ?? []).map((ev) => (
                        <li key={ev.id} style={{ padding: '2px 0', borderBottom: '1px solid #1e293b' }}>
                          #{ev.sequence} <strong>{ev.eventType}</strong> by {ev.actorName} · {ev.occurredAt}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
