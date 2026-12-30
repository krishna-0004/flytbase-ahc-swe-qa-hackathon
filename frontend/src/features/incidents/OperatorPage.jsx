import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { config } from '../../config';
import {
  LocationShareControl,
  ReportForm,
  formatAge,
  formatElapsed,
  mergeDronePositionIfNewer,
  mergeLocationIfNewer,
  upsertById,
} from './shared';
import { DronePanel } from './DronePanel';
import { SharedIncidentMap } from './SharedIncidentMap';
import { StatusPill } from './StatusPill';
import { formatTimelineEvent } from './formatters';
import { computeNeedsAttention } from './attention';
import { FOCUS_RING_CSS, TOKENS, baseButtonStyle, baseInputStyle } from './tokens';

const LAYOUT_CSS = `
  .op-grid {
    display: grid;
    grid-template-columns: minmax(230px, 280px) 1fr minmax(290px, 370px);
    gap: 12px;
    align-items: start;
  }
  @media (max-width: 960px) {
    .op-grid {
      grid-template-columns: 1fr;
    }
  }
`;

const panelStyle = {
  background: TOKENS.surface,
  border: `1px solid ${TOKENS.border}`,
  borderRadius: TOKENS.radius,
  padding: 12,
};

/**
 * Full-width desktop operator command page (stacks cleanly on phone).
 * Three columns: People | Large Map | Drone, Send Message, Timeline.
 */
export function OperatorPage() {
  const [name, setName] = useState('');
  const [operatorKey, setOperatorKey] = useState('operator-secret');
  const [incident, setIncident] = useState(null);
  const [sessionToken, setSessionToken] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [participants, setParticipants] = useState([]);
  const [connectedIds, setConnectedIds] = useState([]);
  const [droneRequests, setDroneRequests] = useState([]);
  const [reviewTypeFilter, setReviewTypeFilter] = useState('all');
  const [reviewPersonFilter, setReviewPersonFilter] = useState('all');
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
  const [copied, setCopied] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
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
    if (Array.isArray(data.connectedIds)) setConnectedIds(data.connectedIds);
    if (Array.isArray(data.droneRequests)) setDroneRequests(data.droneRequests);
    setReports(data.reports ?? []);
    if (Array.isArray(data.shapes)) setShapes(data.shapes);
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
    if (!incident || !sessionToken || incident.status !== 'active') return;
    fetch(`${config.apiUrl}/api/incidents/${incident.id}/drones`, {
      headers: { authorization: `Bearer ${sessionToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!Array.isArray(data?.drones)) return;
        const now = Date.now();
        setDronePositions((prev) => {
          let next = prev;
          for (const d of data.drones) {
            if (d.global_position) next = mergeDronePositionIfNewer(next, d.id, d.global_position, now);
          }
          return next;
        });
      })
      .catch(() => undefined);
  }, [incident?.id, incident?.status, sessionToken]);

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
    socket.on('incident:presence', (msg) => {
      if (msg?.incidentId === incident.id && Array.isArray(msg.connectedIds)) {
        setConnectedIds(msg.connectedIds);
      }
    });
    socket.on('incident:drone_request', (req) => {
      setDroneRequests((prev) => upsertById(prev, req));
    });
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
        prev.map((m) =>
          m.id !== rcpt.messageId
            ? m
            : {
                ...m,
                receipts: (m.receipts ?? []).map((r) =>
                  r.participantId === rcpt.participantId
                    ? { ...r, deliveredAt: rcpt.deliveredAt, acknowledgedAt: rcpt.acknowledgedAt, status: rcpt.status }
                    : r,
                ),
              },
        ),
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
      setConfirmClose(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const inviteUrl = inviteToken ? `${window.location.origin}/join/${inviteToken}` : '';

  async function handleUpdateDroneRequest(requestId, status, assignedDroneId = null) {
    if (!incident) return;
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${incident.id}/drone-requests/${requestId}`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ status, assignedDroneId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `update failed (${res.status})`);
      setDroneRequests((prev) => upsertById(prev, json.request));
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCopyInvite() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy automatically — select the invite link box.');
    }
  }

  // Latest ack status per participant from the most recent instruction addressed to them.
  const latestAckByParticipant = new Map();
  for (const m of instructions) {
    for (const r of m.receipts ?? []) {
      latestAckByParticipant.set(r.participantId, r.status);
    }
  }

  const firstDronePos = Object.values(dronePositions)[0]?.payload?.position;
  const referencePoint = firstDronePos
    ? { lat: firstDronePos.latitude, lng: firstDronePos.longitude }
    : reports[0]
      ? { lat: Number(reports[0].latitude), lng: Number(reports[0].longitude) }
      : null;

  if (!incident) {
    return (
      <div style={{ minHeight: '100vh', background: TOKENS.bg, color: TOKENS.text, padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <style>{FOCUS_RING_CSS}</style>
        <div style={{ maxWidth: 460, margin: '40px auto', ...panelStyle, padding: 24 }}>
          <h1 style={{ marginTop: 0, fontSize: 22 }}>Operator — Start Incident</h1>
          {error && <p role="alert" style={{ color: '#fca5a5', margin: '0 0 12px' }}>{error}</p>}
          <form onSubmit={handleCreate}>
            <label htmlFor="inc-name" style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Incident name</label>
            <input
              id="inc-name"
              className="inc-focus"
              style={{ ...baseInputStyle, marginBottom: 12 }}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Warehouse Search"
              required
            />
            <label htmlFor="op-key" style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Operator key</label>
            <input
              id="op-key"
              className="inc-focus"
              style={{ ...baseInputStyle, marginBottom: 16 }}
              type="password"
              value={operatorKey}
              onChange={(e) => setOperatorKey(e.target.value)}
              required
            />
            <button className="inc-focus" style={{ ...baseButtonStyle, width: '100%' }} type="submit" disabled={busy}>
              {busy ? 'Creating…' : 'Create incident'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: TOKENS.bg, color: TOKENS.text, fontFamily: 'system-ui, sans-serif' }}>
      <style>{FOCUS_RING_CSS + LAYOUT_CSS}</style>

      {/* Top Bar */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 20,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '10px 16px',
          background: TOKENS.surface,
          borderBottom: `1px solid ${TOKENS.border}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 17 }}>{incident.name}</strong>
          <span style={{ fontSize: 13, color: TOKENS.textMuted, fontVariantNumeric: 'tabular-nums' }}>
            {formatElapsed(incident.startedAt, incident.endedAt, nowMs)}
          </span>
          <span style={{ fontSize: 13, color: incident.status === 'active' ? TOKENS.successText : '#fca5a5', fontWeight: 700 }}>
            {incident.status}
          </span>
          <StatusPill state={incident.status !== 'active' ? 'Closed' : socketConnected ? 'Live' : 'Disconnected'} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {incident.status === 'active' && (
            <button
              type="button"
              className="inc-focus"
              style={{ ...baseButtonStyle, background: '#334155', fontSize: 13, padding: '0 14px' }}
              onClick={handleCopyInvite}
            >
              {copied ? 'Copied!' : 'Copy invite link'}
            </button>
          )}
          {incident.status === 'active' && !confirmClose && (
            <button
              type="button"
              className="inc-focus"
              style={{ ...baseButtonStyle, background: TOKENS.danger, fontSize: 13, padding: '0 14px' }}
              onClick={() => setConfirmClose(true)}
              disabled={busy}
            >
              Close incident
            </button>
          )}
          {incident.status === 'active' && confirmClose && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 13, color: '#fde68a' }}>End access for everyone?</span>
              <button
                type="button"
                className="inc-focus"
                style={{ ...baseButtonStyle, background: TOKENS.danger, fontSize: 13, padding: '0 12px' }}
                onClick={handleClose}
                disabled={busy}
              >
                {busy ? 'Closing…' : 'Confirm'}
              </button>
              <button
                type="button"
                className="inc-focus"
                style={{ ...baseButtonStyle, background: '#475569', fontSize: 13, padding: '0 12px' }}
                onClick={() => setConfirmClose(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </header>

      <main style={{ padding: 12, maxWidth: '100%', boxSizing: 'border-box' }}>
        {error && (
          <div role="alert" style={{ background: '#450a0a', color: '#fca5a5', border: '1px solid #f87171', borderRadius: 8, padding: 10, marginBottom: 10 }}>
            {error}
          </div>
        )}

        <div className="op-grid">
          {/* Left Column: People + Invite */}
          <section style={panelStyle}>
            {incident.status === 'active' && (
              <div style={{ marginBottom: 14 }}>
                <label htmlFor="guest-invite-link" style={{ display: 'block', fontSize: 12, color: TOKENS.textMuted, marginBottom: 4 }}>
                  Guest invite link
                </label>
                <input
                  id="guest-invite-link"
                  className="inc-focus"
                  style={{ ...baseInputStyle, fontSize: 12 }}
                  readOnly
                  value={inviteUrl}
                  onFocus={(e) => e.target.select()}
                />
              </div>
            )}
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Roster ({participants.length})</h3>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {participants.map((p) => {
                const ackStatus = latestAckByParticipant.get(p.id);
                return (
                  <li
                    key={p.id}
                    style={{
                      background: TOKENS.surfaceAlt,
                      border: `1px solid ${TOKENS.border}`,
                      borderRadius: 8,
                      padding: 8,
                      marginBottom: 6,
                      fontSize: 13,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                      <span>{p.displayName}</span>
                      <span style={{ color: TOKENS.textMuted, fontSize: 12 }}>
                        {p.leftAt ? 'left' : p.team ?? p.assignedRole}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 12, color: TOKENS.textMuted }}>
                      <span>
                        {incident.status !== 'active'
                          ? 'Closed'
                          : p.leftAt
                            ? 'Left'
                            : connectedIds.includes(p.id)
                              ? '● Connected'
                              : '✕ Disconnected'}
                      </span>
                      {ackStatus && (
                        <span style={{ color: ackStatus === 'acknowledged' ? TOKENS.successText : ackStatus === 'delivered' ? '#7dd3fc' : TOKENS.warningText }}>
                          {ackStatus}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Center Column: Large Map + Reports */}
          <section style={panelStyle}>
            {incident.status === 'active' ? (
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
                  height="58vh"
                  onError={setError}
                />
                <LocationShareControl incidentId={incident.id} sessionToken={sessionToken} onError={setError} />
                <h3 style={{ margin: '10px 0 6px', fontSize: 15 }}>Point Reports ({reports.length})</h3>
                <ReportForm incidentId={incident.id} sessionToken={sessionToken} onError={setError} referencePoint={referencePoint} />
                <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {reports.map((r) => (
                    <li key={r.id} style={{ background: TOKENS.surfaceAlt, borderRadius: 6, padding: '8px 10px', marginBottom: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <strong>{r.label}</strong>
                        <span style={{ fontSize: 12, color: '#cbd5e1' }}>{r.status}</span>
                      </div>
                      <div style={{ fontSize: 12, color: TOKENS.textMuted }}>
                        {Number(r.latitude).toFixed(5)}, {Number(r.longitude).toFixed(5)} · {r.authorName} · {formatAge(r.createdAt, nowMs)}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <div>
                <h3 style={{ marginTop: 0 }}>Incident Closed</h3>
                <button
                  className="inc-focus"
                  style={{ ...baseButtonStyle, background: '#475569', marginBottom: 12 }}
                  type="button"
                  onClick={handleLoadReview}
                >
                  Load read-only review
                </button>
                {review && (() => {
                  const evTypes = [...new Set((review.timeline ?? []).map((e) => e.eventType))];
                  const filtered = (review.timeline ?? []).filter((e) => {
                    if (reviewTypeFilter !== 'all' && e.eventType !== reviewTypeFilter) return false;
                    if (reviewPersonFilter !== 'all' && e.actorId !== reviewPersonFilter) return false;
                    return true;
                  });
                  return (
                    <div style={{ background: TOKENS.surfaceAlt, borderRadius: 8, padding: 12, fontSize: 13 }}>
                      <h4 style={{ margin: '0 0 8px' }}>Closed Incident Review (Read-Only)</h4>
                      <div>Attendance: {review.attendance?.length ?? 0} · Reports: {review.reports?.length ?? 0} · Instructions: {review.instructions?.length ?? 0} · Telemetry: {review.telemetrySamples?.length ?? 0}</div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
                        <select aria-label="Filter by event type" style={{ ...baseInputStyle, width: 'auto', minHeight: 36, fontSize: 12 }} value={reviewTypeFilter} onChange={(e) => setReviewTypeFilter(e.target.value)}>
                          <option value="all">All types</option>
                          {evTypes.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                        <select aria-label="Filter by person" style={{ ...baseInputStyle, width: 'auto', minHeight: 36, fontSize: 12 }} value={reviewPersonFilter} onChange={(e) => setReviewPersonFilter(e.target.value)}>
                          <option value="all">Everyone</option>
                          {(review.attendance ?? []).map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
                        </select>
                        <button type="button" onClick={() => setReviewTypeFilter('incident.created')} style={{ ...baseButtonStyle, minHeight: 32, padding: '0 8px', fontSize: 11, background: '#334155' }}>Started</button>
                        <button type="button" onClick={() => setReviewTypeFilter('map.report_added')} style={{ ...baseButtonStyle, minHeight: 32, padding: '0 8px', fontSize: 11, background: '#334155' }}>Hazards</button>
                        <button type="button" onClick={() => setReviewTypeFilter('communication.instruction_sent')} style={{ ...baseButtonStyle, minHeight: 32, padding: '0 8px', fontSize: 11, background: '#334155' }}>Instructions</button>
                        <button type="button" onClick={() => setReviewTypeFilter('incident.closed')} style={{ ...baseButtonStyle, minHeight: 32, padding: '0 8px', fontSize: 11, background: '#334155' }}>Closed</button>
                      </div>
                      <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
                        {filtered.map((ev) => (
                          <li key={ev.id} style={{ padding: '4px 0', borderBottom: `1px solid ${TOKENS.border}` }}>
                            {formatTimelineEvent(ev, review.attendance)} · {ev.occurredAt}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })()}
              </div>
            )}
          </section>

          {/* Right Column: Needs Attention, Drone, Drone Requests, Send Message, Timeline */}
          <section style={panelStyle}>
            {incident.status === 'active' && (() => {
              const attention = computeNeedsAttention({
                instructions,
                participants,
                connectedIds,
                droneTelemetry: Object.fromEntries(
                  Object.entries(dronePositions).map(([id, d]) => [id, { battery: d?.battery ?? null }]),
                ),
                nowMs,
              });
              if (attention.length === 0) return null;
              return (
                <div style={{ background: '#451a03', border: '1px solid #f59e0b', borderRadius: 8, padding: 10, marginBottom: 10, fontSize: 12 }}>
                  <strong style={{ color: '#fde68a' }}>Needs attention ({attention.length})</strong>
                  {attention.map((a, i) => (
                    <div key={`${a.kind}-${i}`} style={{ marginTop: 4 }}>
                      <strong>{a.label}</strong> — <span style={{ color: '#fde68a' }}>{a.detail}</span>
                    </div>
                  ))}
                </div>
              );
            })()}
            {incident.status === 'active' && droneRequests.length > 0 && (
              <div style={{ background: TOKENS.surfaceAlt, border: `1px solid ${TOKENS.border}`, borderRadius: 8, padding: 10, marginBottom: 10, fontSize: 12 }}>
                <strong>Drone requests ({droneRequests.length})</strong>
                {droneRequests.map((req) => (
                  <div key={req.id} style={{ marginTop: 6, paddingTop: 6, borderTop: `1px solid ${TOKENS.border}` }}>
                    <div><strong>{req.requesterName}</strong>: {req.note || 'Inspect location'} ({req.status})</div>
                    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                      {['seen', 'watching', 'done'].map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleUpdateDroneRequest(req.id, st, Object.keys(dronePositions)[0] ?? 'drone-1')}
                          style={{ ...baseButtonStyle, minHeight: 30, padding: '0 8px', fontSize: 11, background: req.status === st ? '#16a34a' : '#334155', textTransform: 'capitalize' }}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {incident.status === 'active' && (
              <DronePanel
                incidentId={incident.id}
                sessionToken={sessionToken}
                socket={socketObj}
                socketConnected={socketConnected}
              />
            )}

            {incident.status === 'active' && (
              <>
                <h3 style={{ margin: '10px 0 6px', fontSize: 15 }}>Emergency Instruction</h3>
                <form onSubmit={handleSendInstruction} style={{ marginBottom: 12 }}>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                    <select aria-label="Message priority" className="inc-focus" style={{ ...baseInputStyle, flex: 1 }} value={msgPriority} onChange={(e) => setMsgPriority(e.target.value)}>
                      <option value="emergency">Emergency</option>
                      <option value="normal">Normal</option>
                    </select>
                    <select aria-label="Message audience" className="inc-focus" style={{ ...baseInputStyle, flex: 1 }} value={audienceType} onChange={(e) => setAudienceType(e.target.value)}>
                      <option value="all">Everyone</option>
                      <option value="team">Team</option>
                      <option value="person">Person</option>
                    </select>
                    {audienceType === 'team' && (
                      <select aria-label="Target team" className="inc-focus" style={{ ...baseInputStyle, flex: 1 }} value={audienceTarget} onChange={(e) => setAudienceTarget(e.target.value)}>
                        <option value="Fire">Fire</option>
                        <option value="Medical">Medical</option>
                        <option value="Police">Police</option>
                        <option value="Utility">Utility</option>
                      </select>
                    )}
                    {audienceType === 'person' && (
                      <select aria-label="Target person" className="inc-focus" style={{ ...baseInputStyle, flex: 1 }} value={audienceTarget} onChange={(e) => setAudienceTarget(e.target.value)}>
                        {participants.map((p) => (
                          <option key={p.id} value={p.id}>{p.displayName}</option>
                        ))}
                      </select>
                    )}
                  </div>
                  <input
                    aria-label="Instruction message"
                    className="inc-focus"
                    style={{ ...baseInputStyle, marginBottom: 8 }}
                    value={instructionBody}
                    onChange={(e) => setInstructionBody(e.target.value)}
                    placeholder="e.g. Clear north gate immediately"
                    required
                  />
                  <button className="inc-focus" style={{ ...baseButtonStyle, width: '100%', background: '#c2410c' }} type="submit" disabled={busy}>
                    Send to everyone
                  </button>
                </form>
              </>
            )}

            <h3 style={{ margin: '10px 0 6px', fontSize: 15 }}>Instructions ({instructions.length})</h3>
            {instructions.length === 0 ? (
              <p style={{ color: TOKENS.textMuted, fontSize: 13, marginTop: 0 }}>None sent yet.</p>
            ) : (
              instructions.map((m) => (
                <div key={m.id} style={{ background: TOKENS.surfaceAlt, borderRadius: 8, padding: 10, marginBottom: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>{m.body}</div>
                  <div style={{ fontSize: 12, color: TOKENS.textMuted, marginBottom: 4 }}>
                    Sent {formatAge(m.createdAt, nowMs)}
                  </div>
                  {(m.receipts ?? []).map((r) => (
                    <div key={r.participantId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '2px 0' }}>
                      <span>{r.displayName}</span>
                      <span style={{ textTransform: 'capitalize', color: r.status === 'acknowledged' ? TOKENS.successText : r.status === 'delivered' ? '#7dd3fc' : TOKENS.warningText }}>
                        {r.status}
                      </span>
                    </div>
                  ))}
                </div>
              ))
            )}

            <h3 style={{ margin: '12px 0 6px', fontSize: 15 }}>Timeline ({timeline.length})</h3>
            <ul
              tabIndex={0}
              aria-label="Incident timeline"
              style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: 13, maxHeight: 240, overflowY: 'auto' }}
            >
              {timeline.map((ev) => (
                <li key={ev.id} style={{ padding: '6px 0', borderBottom: `1px solid ${TOKENS.border}` }}>
                  <div>{formatTimelineEvent(ev, participants)}</div>
                  <div style={{ fontSize: 11, color: TOKENS.textMuted }}>{formatAge(ev.occurredAt, nowMs)}</div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </main>
    </div>
  );
}
