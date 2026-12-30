import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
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
import { JoinTopBar } from './JoinTopBar';
import { EmergencyBanner } from './EmergencyBanner';
import { BottomTabs } from './BottomTabs';
import { formatTimelineEvent } from './formatters';
import { buildCatchUpSummary } from './attention';
import { FOCUS_RING_CSS, TOKENS, baseButtonStyle, baseInputStyle } from './tokens';
import { clearGuestSession, loadGuestSession, saveGuestSession } from './sessionStorage';

function makeRequestId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Phone-first responder page (also scales cleanly to desktop).
 * Same APIs and socket behaviour; composed of small reusable components.
 */
export function JoinPage() {
  const { token } = useParams();
  const [inviteInfo, setInviteInfo] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [team, setTeam] = useState('Fire');
  const [joined, setJoined] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [reports, setReports] = useState([]);
  const [shapes, setShapes] = useState([]);
  const [dronePositions, setDronePositions] = useState({});
  const [participantLocations, setParticipantLocations] = useState({});
  const [instructions, setInstructions] = useState([]);
  const [timeline, setTimeline] = useState([]);
  const [droneRequests, setDroneRequests] = useState([]);
  const [showCatchUp, setShowCatchUp] = useState(true);
  const [reqNote, setReqNote] = useState('');
  const [reqLat, setReqLat] = useState('18.5613');
  const [reqLng, setReqLng] = useState('73.6944');
  const [activeTab, setActiveTab] = useState('messages');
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

    // Attempt to restore a previously stored guest session after validating server-side.
    const saved = loadGuestSession(token);
    if (!saved) return;
    fetch(`${config.apiUrl}/api/incidents/${saved.incident.id}/recovery`, {
      headers: { authorization: `Bearer ${saved.sessionToken}` },
    })
      .then(async (res) => {
        if (!res.ok) {
          clearGuestSession(token);
          return;
        }
        const data = await res.json();
        setJoined(saved);
        if (Array.isArray(data.participants)) setParticipants(data.participants);
        setReports(data.reports ?? []);
        if (Array.isArray(data.shapes)) setShapes(data.shapes);
        if (Array.isArray(data.locations)) {
          setParticipantLocations((prev) => {
            let next = prev;
            for (const loc of data.locations) next = mergeLocationIfNewer(next, loc);
            return next;
          });
        }
        if (Array.isArray(data.droneRequests)) setDroneRequests(data.droneRequests);
        setInstructions(data.instructions ?? []);
        setTimeline(data.timeline ?? []);
      })
      .catch(() => undefined);
  }, [token]);

  async function loadRecovery(incidentId, sessionToken) {
    const res = await fetch(`${config.apiUrl}/api/incidents/${incidentId}/recovery`, {
      headers: { authorization: `Bearer ${sessionToken}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.participants)) setParticipants(data.participants);
    setReports(data.reports ?? []);
    if (Array.isArray(data.shapes)) setShapes(data.shapes);
    if (Array.isArray(data.locations)) {
      setParticipantLocations((prev) => {
        let next = prev;
        for (const loc of data.locations) next = mergeLocationIfNewer(next, loc);
        return next;
      });
    }
    if (Array.isArray(data.droneRequests)) setDroneRequests(data.droneRequests);
    setInstructions(data.instructions ?? []);
    setTimeline(data.timeline ?? []);
  }

  // Load initial drone positions so drones appear on the map by default
  useEffect(() => {
    if (!joined?.sessionToken || !joined?.incident?.id) return;
    fetch(`${config.apiUrl}/api/incidents/${joined.incident.id}/drones`, {
      headers: { authorization: `Bearer ${joined.sessionToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!Array.isArray(data?.drones)) return;
        const now = Date.now();
        setDronePositions((prev) => {
          let next = prev;
          for (const d of data.drones) {
            if (d.global_position) {
              next = mergeDronePositionIfNewer(next, d.id, d.global_position, now);
            }
          }
          return next;
        });
      })
      .catch(() => undefined);
  }, [joined?.sessionToken, joined?.incident?.id]);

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
    socket.on('incident:drone_request', (req) => {
      setDroneRequests((prev) => upsertById(prev, req));
    });
    socket.on('incident:roster', (msg) => {
      if (msg?.incidentId === joined.incident.id && Array.isArray(msg.participants)) {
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
    });
    socket.on('incident:closed', () => {
      clearGuestSession(token);
      setClosed(true);
    });
    socket.on('disconnect', (reason) => {
      setSocketConnected(false);
      if (reason === 'io server disconnect') {
        clearGuestSession(token);
        setClosed(true);
      }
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
      saveGuestSession(token, json);
      setJoined(json);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAskDroneTeam(e) {
    e.preventDefault();
    if (!joined) return;
    setError('');
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${joined.incident.id}/drone-requests`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${joined.sessionToken}`,
        },
        body: JSON.stringify({
          latitude: Number(reqLat),
          longitude: Number(reqLng),
          note: reqNote.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `request failed (${res.status})`);
      setReqNote('');
      setDroneRequests((prev) => upsertById(prev, json.request));
    } catch (err) {
      setError(err.message);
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
      clearGuestSession(token);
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

  const firstDronePos = Object.values(dronePositions)[0]?.payload?.position;
  const referencePoint = firstDronePos
    ? { lat: firstDronePos.latitude, lng: firstDronePos.longitude }
    : reports[0]
      ? { lat: Number(reports[0].latitude), lng: Number(reports[0].longitude) }
      : null;

  if (closed) {
    return (
      <div style={{ minHeight: '100vh', background: TOKENS.bg, color: TOKENS.text, padding: 20, fontFamily: 'system-ui, sans-serif' }}>
        <style>{FOCUS_RING_CSS}</style>
        <div style={{ maxWidth: 460, margin: '40px auto', background: TOKENS.surface, borderRadius: TOKENS.radius, padding: 20, border: `1px solid ${TOKENS.border}` }}>
          <h2 style={{ marginTop: 0 }}>Access Ended</h2>
          <p style={{ color: '#fca5a5', marginBottom: 0 }}>This incident has been closed. Your access has ended.</p>
        </div>
      </div>
    );
  }

  if (!joined) {
    return (
      <div style={{ minHeight: '100vh', background: TOKENS.bg, color: TOKENS.text, padding: 16, fontFamily: 'system-ui, sans-serif' }}>
        <style>{FOCUS_RING_CSS}</style>
        <div style={{ maxWidth: 440, margin: '24px auto', background: TOKENS.surface, borderRadius: TOKENS.radius, padding: 20, border: `1px solid ${TOKENS.border}` }}>
          <h1 style={{ marginTop: 0, fontSize: 22 }}>Join Incident</h1>
          {error && <p role="alert" style={{ color: '#fca5a5', background: '#450a0a', padding: 10, borderRadius: 8, margin: '0 0 12px' }}>{error}</p>}
          {inviteInfo ? (
            <form onSubmit={handleJoin}>
              <p style={{ marginTop: 0, color: '#cbd5e1', fontSize: 14 }}>
                Joining: <strong>{inviteInfo.incidentName}</strong>
              </p>
              <label htmlFor="guest-name" style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Your name</label>
              <input
                id="guest-name"
                className="inc-focus"
                style={{ ...baseInputStyle, marginBottom: 12 }}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Enter your name"
                required
              />
              <label htmlFor="guest-team" style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Team</label>
              <select
                id="guest-team"
                className="inc-focus"
                style={{ ...baseInputStyle, marginBottom: 16 }}
                value={team}
                onChange={(e) => setTeam(e.target.value)}
              >
                <option value="Fire">Fire</option>
                <option value="Medical">Medical</option>
                <option value="Police">Police</option>
                <option value="Utility">Utility</option>
              </select>
              <button
                className="inc-focus"
                style={{ ...baseButtonStyle, width: '100%', minHeight: 48, background: TOKENS.success, color: '#052e16', fontWeight: 700 }}
                type="submit"
                disabled={busy}
              >
                {busy ? 'Joining…' : 'Join incident'}
              </button>
            </form>
          ) : (
            !error && <p style={{ color: TOKENS.textMuted }}>Checking your invitation link…</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: TOKENS.bg, color: TOKENS.text, fontFamily: 'system-ui, sans-serif', paddingBottom: 68 }}>
      <style>{FOCUS_RING_CSS}</style>
      <JoinTopBar
        incidentName={joined.incident?.name ?? 'Incident'}
        elapsed={formatElapsed(joined.incident?.startedAt, joined.incident?.endedAt, nowMs)}
        connected={socketConnected}
        onLeave={handleLeave}
      />

        <EmergencyBanner instructions={unacked} onAck={handleAck} />

        {showCatchUp && (reports.length > 0 || shapes.length > 0 || unacked.length > 0) && (() => {
          const catchUp = buildCatchUpSummary({ shapes, instructions, reports, timeline, participants });
          return (
            <div style={{ background: TOKENS.surface, border: `1px solid ${TOKENS.border}`, borderRadius: 10, padding: 10, marginBottom: 10, fontSize: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>Catch-up Summary</strong>
                <button type="button" onClick={() => setShowCatchUp(false)} style={{ background: 'transparent', border: 'none', color: TOKENS.textMuted, cursor: 'pointer', fontSize: 14 }}>✕</button>
              </div>
              <div style={{ color: '#cbd5e1', marginTop: 4 }}>
                Boundary: {catchUp.boundaryLabel} · Hazards: {catchUp.openHazardsCount} · Active orders: {catchUp.activeInstructionsCount}
              </div>
            </div>
          );
        })()}

      <main style={{ maxWidth: 960, margin: '0 auto', padding: '10px 12px' }}>
        {error && (
          <div role="alert" style={{ background: '#450a0a', color: '#fca5a5', border: '1px solid #f87171', borderRadius: 8, padding: 10, marginBottom: 10, fontSize: 13 }}>
            {error}
          </div>
        )}

        <p style={{ margin: '0 0 8px', fontSize: 13, color: TOKENS.successText }}>
          Joined as <strong>{joined.participant?.displayName}</strong>
          {joined.participant?.team ? ` (${joined.participant.team})` : ''}
        </p>

        {/* Map shrinks when a panel below is open so tabs swap directly underneath without long scroll */}
        <SharedIncidentMap
          incidentId={joined.incident.id}
          sessionToken={joined.sessionToken}
          isOwner={false}
          dronePositions={dronePositions}
          reports={reports}
          shapes={shapes}
          participantLocations={participantLocations}
          socketConnected={socketConnected}
          height={activeTab ? '34vh' : '50vh'}
          onError={setError}
        />

        <div style={{ maxHeight: '42vh', overflowY: 'auto', paddingRight: 2 }}>

        {activeTab === 'messages' && (
          <section aria-label="Messages">
            <h2 style={{ fontSize: 16, margin: '8px 0' }}>Messages ({instructions.length})</h2>
            {instructions.length === 0 ? (
              <p style={{ color: TOKENS.textMuted, fontSize: 14 }}>No messages yet. Urgent orders will stay pinned at the top.</p>
            ) : (
              instructions.map((m) => (
                <div key={m.id} style={{ background: TOKENS.surface, border: `1px solid ${TOKENS.border}`, borderRadius: 8, padding: 12, marginBottom: 8 }}>
                  <div style={{ fontSize: 12, color: TOKENS.textMuted, marginBottom: 4 }}>
                    {m.priority === 'emergency' ? '▲ Emergency' : 'Message'} · {formatAge(m.createdAt, nowMs)}
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 600 }}>{m.body}</div>
                </div>
              ))
            )}
          </section>
        )}

        {activeTab === 'report' && (
          <section aria-label="Report">
            <h2 style={{ fontSize: 16, margin: '8px 0' }}>Share Location & Report</h2>
            <LocationShareControl incidentId={joined.incident.id} sessionToken={joined.sessionToken} onError={setError} />
            <form onSubmit={handleAskDroneTeam} style={{ background: TOKENS.surface, border: `1px solid ${TOKENS.border}`, borderRadius: 8, padding: 10, marginBottom: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Ask Drone Team</div>
              <input className="inc-focus" style={{ ...baseInputStyle, marginBottom: 6 }} value={reqNote} onChange={(e) => setReqNote(e.target.value)} placeholder="What should the drone inspect?" />
              <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                <input className="inc-focus" style={baseInputStyle} value={reqLat} onChange={(e) => setReqLat(e.target.value)} placeholder="Lat" />
                <input className="inc-focus" style={baseInputStyle} value={reqLng} onChange={(e) => setReqLng(e.target.value)} placeholder="Lng" />
              </div>
              <button type="submit" className="inc-focus" style={{ ...baseButtonStyle, width: '100%', background: '#0369a1' }}>Ask drone team</button>
              {droneRequests.map((req) => (
                <div key={req.id} style={{ fontSize: 12, color: '#cbd5e1', marginTop: 6 }}>
                  {req.note || 'Inspect location'} — <strong style={{ textTransform: 'capitalize' }}>{req.status}</strong>
                  {req.assignedDroneId ? ` (${req.assignedDroneId})` : ''}
                </div>
              ))}
            </form>
            <ReportForm
              incidentId={joined.incident.id}
              sessionToken={joined.sessionToken}
              onError={setError}
              referencePoint={referencePoint}
            />
            <h3 style={{ fontSize: 15, margin: '12px 0 6px' }}>Reports ({reports.length})</h3>
            {reports.length === 0 ? (
              <p style={{ color: TOKENS.textMuted, fontSize: 14 }}>No reports shared yet.</p>
            ) : (
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {reports.map((r) => (
                  <li key={r.id} style={{ background: TOKENS.surface, border: `1px solid ${TOKENS.border}`, borderRadius: 8, padding: 10, marginBottom: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <strong>{r.label}</strong>
                      <span style={{ fontSize: 12, color: '#cbd5e1', textTransform: 'capitalize' }}>{r.status}</span>
                    </div>
                    <div style={{ fontSize: 12, color: TOKENS.textMuted, marginTop: 2 }}>
                      {Number(r.latitude).toFixed(5)}, {Number(r.longitude).toFixed(5)} · {formatAge(r.createdAt, nowMs)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {activeTab === 'drone' && (
          <section aria-label="Drone">
            <h2 style={{ fontSize: 16, margin: '8px 0' }}>Drone Feed</h2>
            <DronePanel
              incidentId={joined.incident.id}
              sessionToken={joined.sessionToken}
              socket={socketObj}
              socketConnected={socketConnected}
            />
          </section>
        )}

        {activeTab === 'timeline' && (
          <section aria-label="Timeline">
            <h2 style={{ fontSize: 16, margin: '8px 0' }}>Timeline ({timeline.length})</h2>
            {timeline.length === 0 ? (
              <p style={{ color: TOKENS.textMuted, fontSize: 14 }}>No activity recorded yet.</p>
            ) : (
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {timeline.map((ev) => (
                  <li key={ev.id} style={{ padding: '10px 4px', borderBottom: `1px solid ${TOKENS.border}`, fontSize: 14 }}>
                    <div>{formatTimelineEvent(ev, participants)}</div>
                    <div style={{ fontSize: 12, color: TOKENS.textMuted, marginTop: 2 }}>
                      {formatAge(ev.occurredAt, nowMs)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        </div>
      </main>

      <BottomTabs activeTab={activeTab} onChange={setActiveTab} unreadCount={unacked.length} />
    </div>
  );
}
