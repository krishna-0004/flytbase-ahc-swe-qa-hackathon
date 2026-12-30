import { useState } from 'react';
import { config } from '../../config';
import { distanceKm } from './formatters';
import { TOKENS } from './tokens';

export const inputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '10px 12px',
  borderRadius: 8,
  border: '1px solid #334155',
  background: '#0f172a',
  color: '#f8fafc',
  marginBottom: 10,
  fontSize: 15,
};

export const btnStyle = {
  padding: '10px 14px',
  borderRadius: 8,
  border: 'none',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 600,
  cursor: 'pointer',
  fontSize: 14,
};

/**
 * Formats an ISO timestamp as a short relative age string.
 * @param {string} iso
 * @param {number} nowMs
 */
export function formatAge(iso, nowMs) {
  const sec = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ago`;
}

/**
 * Formats incident running time (`MM:SS` or `HH:MM:SS`) from start until end (or now).
 * @param {string | undefined} startedAt
 * @param {string | null | undefined} endedAt
 * @param {number} nowMs
 */
export function formatElapsed(startedAt, endedAt, nowMs) {
  if (!startedAt) return '00:00';
  const start = Date.parse(startedAt);
  const end = endedAt ? Date.parse(endedAt) : nowMs;
  const totalSec = Math.max(0, Math.floor((end - start) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Upserts an item by `id` so live pushes and recovery snapshots never duplicate entries.
 * @param {any[]} list
 * @param {any} item
 */
export function upsertById(list, item) {
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx === -1) return [...list, item];
  const copy = list.slice();
  copy[idx] = item;
  return copy;
}

/**
 * Monotonically merges a participant location update so older data never replaces newer.
 * @param {Record<string, any>} mapByParticipant
 * @param {any} incoming
 */
export function mergeLocationIfNewer(mapByParticipant, incoming) {
  if (!incoming?.participantId) return mapByParticipant;
  const prev = mapByParticipant[incoming.participantId];
  if (prev) {
    const prevTime = Date.parse(prev.capturedAt);
    const nextTime = Date.parse(incoming.capturedAt);
    if (nextTime < prevTime) return mapByParticipant;
    if (nextTime === prevTime && (incoming.sequence ?? 0) < (prev.sequence ?? 0)) {
      return mapByParticipant;
    }
  }
  return { ...mapByParticipant, [incoming.participantId]: incoming };
}

/**
 * Monotonically merges a drone global_position update by source timestamp.
 * @param {Record<string, any>} mapByDrone
 * @param {string} deviceId
 * @param {any} payload
 * @param {number} receivedAt
 */
export function mergeDronePositionIfNewer(mapByDrone, deviceId, payload, receivedAt) {
  const prev = mapByDrone[deviceId];
  const nextTs = payload?.timestamp ?? receivedAt;
  if (prev && nextTs < (prev.timestamp ?? 0)) return mapByDrone;
  return {
    ...mapByDrone,
    [deviceId]: {
      deviceId,
      payload,
      timestamp: nextTs,
      receivedAt,
    },
  };
}

/**
 * Reusable point report form (supports device GPS or typed lat/lng).
 */
export function ReportForm({ incidentId, sessionToken, onError, referencePoint = null }) {
  const [label, setLabel] = useState('');
  const [status, setStatus] = useState('open');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [pendingFarKm, setPendingFarKm] = useState(null);
  const [busy, setBusy] = useState(false);

  function handleUseLocation() {
    if (!navigator.geolocation) {
      onError('Location is not available on this device. Please type latitude and longitude.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setPendingFarKm(null);
      },
      () => onError('Location permission denied. You can still type coordinates manually.'),
    );
  }

  async function saveReport(latitude, longitude) {
    onError('');
    setBusy(true);
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${incidentId}/reports`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ label: label.trim(), status, latitude, longitude }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `report failed (${res.status})`);
      setLabel('');
      setPendingFarKm(null);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      onError('Enter valid numeric latitude and longitude.');
      return;
    }
    if (referencePoint && Number.isFinite(referencePoint.lat) && Number.isFinite(referencePoint.lng)) {
      const km = distanceKm(referencePoint.lat, referencePoint.lng, latitude, longitude);
      if (km > 20 && pendingFarKm === null) {
        setPendingFarKm(km);
        return;
      }
    }
    await saveReport(latitude, longitude);
  }

  return (
    <form onSubmit={handleSubmit} style={{ marginBottom: 14 }}>
      <label htmlFor="report-label" style={{ display: 'block', fontSize: 13, color: TOKENS.textMuted, marginBottom: 4 }}>Label</label>
      <input
        id="report-label"
        className="inc-focus"
        style={{ ...inputStyle, minHeight: TOKENS.tapMin }}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="Report label (e.g. Gate blocked)"
        required
      />
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <select
          aria-label="Report status"
          className="inc-focus"
          style={{ ...inputStyle, marginBottom: 0, flex: 1, minHeight: TOKENS.tapMin }}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="open">Open</option>
          <option value="hazard">Hazard</option>
          <option value="clear">Clear</option>
        </select>
        <button
          type="button"
          className="inc-focus"
          style={{ ...btnStyle, background: '#475569', minHeight: TOKENS.tapMin }}
          onClick={handleUseLocation}
        >
          Use my location
        </button>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          className="inc-focus"
          style={{ ...inputStyle, minHeight: TOKENS.tapMin }}
          value={lat}
          onChange={(e) => { setLat(e.target.value); setPendingFarKm(null); }}
          placeholder="Latitude"
          required
        />
        <input
          className="inc-focus"
          style={{ ...inputStyle, minHeight: TOKENS.tapMin }}
          value={lng}
          onChange={(e) => { setLng(e.target.value); setPendingFarKm(null); }}
          placeholder="Longitude"
          required
        />
      </div>
      {pendingFarKm !== null && (
        <div
          role="alert"
          style={{
            background: '#451a03',
            border: '1px solid #f59e0b',
            borderRadius: 8,
            padding: 10,
            marginBottom: 10,
            fontSize: 13,
            color: '#fde68a',
          }}
        >
          Warning: this point is <strong>{pendingFarKm.toFixed(1)} km</strong> from the incident. Save anyway?
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className="inc-focus"
              style={{ ...btnStyle, background: '#d97706', minHeight: TOKENS.tapMin }}
              onClick={() => saveReport(Number(lat), Number(lng))}
              disabled={busy}
            >
              Save anyway
            </button>
            <button
              type="button"
              className="inc-focus"
              style={{ ...btnStyle, background: '#475569', minHeight: TOKENS.tapMin }}
              onClick={() => setPendingFarKm(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <button className="inc-focus" style={{ ...btnStyle, minHeight: TOKENS.tapMin, width: '100%' }} type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Add report'}
      </button>
    </form>
  );
}

/**
 * Compact participant location sharing control (GPS or typed lat/lng; denied => "location unknown").
 */
export function LocationShareControl({ incidentId, sessionToken, onError }) {
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [statusText, setStatusText] = useState('location unknown');
  const [busy, setBusy] = useState(false);

  async function submitLocation(latitude, longitude, source) {
    setBusy(true);
    onError?.('');
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${incidentId}/location`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ latitude, longitude, source }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `location failed (${res.status})`);
      setStatusText(`Shared (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`);
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleGps() {
    if (!navigator.geolocation) {
      setStatusText('location unknown');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const la = Number(pos.coords.latitude.toFixed(6));
        const ln = Number(pos.coords.longitude.toFixed(6));
        setLat(String(la));
        setLng(String(ln));
        void submitLocation(la, ln, 'gps');
      },
      () => {
        setStatusText('location unknown');
      },
    );
  }

  function handleTyped(e) {
    e.preventDefault();
    const la = Number(lat);
    const ln = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln)) {
      setStatusText('location unknown');
      onError?.('Enter valid numeric latitude and longitude.');
      return;
    }
    void submitLocation(la, ln, 'typed');
  }

  return (
    <div style={{ background: '#0f172a', borderRadius: 8, padding: 10, marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>My Location</span>
        <span style={{ fontSize: 12, color: statusText === 'location unknown' ? '#94a3b8' : '#4ade80' }}>
          {statusText}
        </span>
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        <button type="button" style={{ ...btnStyle, background: '#475569', fontSize: 12, padding: '6px 10px' }} onClick={handleGps} disabled={busy}>
          Share GPS
        </button>
      </div>
      <form onSubmit={handleTyped} style={{ display: 'flex', gap: 6 }}>
        <input style={{ ...inputStyle, marginBottom: 0, fontSize: 13, padding: '6px 8px' }} value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Lat" />
        <input style={{ ...inputStyle, marginBottom: 0, fontSize: 13, padding: '6px 8px' }} value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Lng" />
        <button type="submit" style={{ ...btnStyle, fontSize: 12, padding: '6px 10px' }} disabled={busy}>
          Set
        </button>
      </form>
    </div>
  );
}
