import { useEffect, useRef, useState } from 'react';
import { config } from '../../config';
import { playWhep } from '../../components/whep';
import {
  evaluateTelemetryFreshness,
  evaluateVideoFreshness,
  formatAgeMs,
} from './freshness';

const BATTERY_PERIOD_MS = 1000;
const POSITION_PERIOD_MS = 500;

const STATE_COLOR = {
  Live: '#4ade80',
  Delayed: '#facc15',
  Stale: '#fb923c',
  Disconnected: '#f87171',
  Unavailable: '#94a3b8',
};

function StateBadge({ label, state, ageMs }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
      <span style={{ color: '#94a3b8' }}>{label}:</span>
      <span style={{ color: STATE_COLOR[state] ?? '#94a3b8', fontWeight: 700 }}>{state}</span>
      <span style={{ color: '#64748b' }}>{formatAgeMs(ageMs)}</span>
    </span>
  );
}

/**
 * Shared M3 drone picker showing live video, battery, and position with independent
 * freshness states (`Live` | `Delayed` | `Stale` | `Disconnected` | `Unavailable`) + age.
 * Receives telemetry solely through the authenticated `/incidents` socket.
 */
export function DronePanel({ incidentId, sessionToken, socket, socketConnected }) {
  const [drones, setDrones] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [telemetry, setTelemetry] = useState({});
  const [lastFrameAt, setLastFrameAt] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const videoRef = useRef(null);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  // Load initial drone list + retained snapshot
  useEffect(() => {
    if (!incidentId || !sessionToken) return;
    fetch(`${config.apiUrl}/api/incidents/${incidentId}/drones`, {
      headers: { authorization: `Bearer ${sessionToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.drones) return;
        setDrones(data.drones);
        if (!selectedId && data.drones.length > 0) setSelectedId(data.drones[0].id);
        const now = Date.now();
        setTelemetry((prev) => {
          const next = { ...prev };
          for (const d of data.drones) {
            next[d.id] = {
              battery: d.battery ? { payload: d.battery, at: now } : prev[d.id]?.battery ?? null,
              global_position: d.global_position
                ? { payload: d.global_position, at: now }
                : prev[d.id]?.global_position ?? null,
              video: d.video ?? prev[d.id]?.video ?? null,
            };
          }
          return next;
        });
      })
      .catch(() => undefined);
  }, [incidentId, sessionToken, socketConnected]);

  // Listen to authenticated /incidents telemetry stream
  useEffect(() => {
    if (!socket) return undefined;
    const onTelemetry = (msg) => {
      if (!msg?.deviceId || !msg?.attribute) return;
      const now = Date.now();
      setTelemetry((prev) => {
        const cur = prev[msg.deviceId] ?? {};
        if (msg.attribute === 'video') {
          return { ...prev, [msg.deviceId]: { ...cur, video: msg.payload } };
        }
        return {
          ...prev,
          [msg.deviceId]: { ...cur, [msg.attribute]: { payload: msg.payload, at: now } },
        };
      });
    };
    socket.on('incident:telemetry', onTelemetry);
    return () => {
      socket.off('incident:telemetry', onTelemetry);
    };
  }, [socket]);

  const current = telemetry[selectedId] ?? {};
  const videoUrl = current.video?.enabled ? current.video.url : null;

  // Switching drones clears the old picture immediately, plays WHEP, and tracks real frames
  useEffect(() => {
    const video = videoRef.current;
    setLastFrameAt(null);
    if (video) {
      video.srcObject = null;
      video.load();
    }
    if (!video || !videoUrl) return undefined;

    let cancelled = false;
    let rvfcId = null;

    const onFrame = () => {
      if (cancelled) return;
      setLastFrameAt(Date.now());
      if (typeof video.requestVideoFrameCallback === 'function') {
        rvfcId = video.requestVideoFrameCallback(onFrame);
      }
    };

    const onTimeUpdate = () => {
      if (!cancelled) setLastFrameAt(Date.now());
    };

    if (typeof video.requestVideoFrameCallback === 'function') {
      rvfcId = video.requestVideoFrameCallback(onFrame);
    } else {
      video.addEventListener('timeupdate', onTimeUpdate);
    }

    const stopWhep = playWhep(videoUrl, video, () => undefined);

    return () => {
      cancelled = true;
      if (rvfcId != null && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(rvfcId);
      }
      video.removeEventListener('timeupdate', onTimeUpdate);
      stopWhep();
      video.srcObject = null;
      video.load();
    };
  }, [selectedId, videoUrl]);

  const videoFresh = evaluateVideoFreshness({
    enabled: Boolean(videoUrl),
    lastFrameAt,
    nowMs,
  });
  const batteryFresh = evaluateTelemetryFreshness({
    socketConnected,
    lastAt: current.battery?.at ?? null,
    periodMs: BATTERY_PERIOD_MS,
    nowMs,
  });
  const positionFresh = evaluateTelemetryFreshness({
    socketConnected,
    lastAt: current.global_position?.at ?? null,
    periodMs: POSITION_PERIOD_MS,
    nowMs,
  });

  const bat = current.battery?.payload;
  const pos = current.global_position?.payload?.position;

  return (
    <div style={{ background: '#0f172a', borderRadius: 10, padding: 12, marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <strong style={{ fontSize: 14 }}>Drone Feed</strong>
        <select
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          style={{
            background: '#1e293b',
            color: '#f8fafc',
            border: '1px solid #334155',
            borderRadius: 6,
            padding: '4px 8px',
            fontSize: 13,
          }}
        >
          {drones.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>

      <div style={{ position: 'relative', background: '#020617', borderRadius: 8, overflow: 'hidden', marginBottom: 8 }}>
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          style={{ width: '100%', display: 'block', minHeight: 160, objectFit: 'cover' }}
        />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <StateBadge label="Video" state={videoFresh.state} ageMs={videoFresh.ageMs} />
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
          <span>Battery: {bat ? `${bat.percent}%` : '—'}</span>
          <StateBadge label="State" state={batteryFresh.state} ageMs={batteryFresh.ageMs} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
          <span>
            Pos: {pos ? `${pos.latitude.toFixed(5)}, ${pos.longitude.toFixed(5)} (${pos.height.toFixed(0)}m)` : '—'}
          </span>
          <StateBadge label="State" state={positionFresh.state} ageMs={positionFresh.ageMs} />
        </div>
      </div>
    </div>
  );
}
