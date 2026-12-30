import { useState } from 'react';
import { config } from '../../config';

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
  background: '#3b82f6',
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
 * Reusable point report form (supports device GPS or typed lat/lng).
 */
export function ReportForm({ incidentId, sessionToken, onError }) {
  const [label, setLabel] = useState('');
  const [status, setStatus] = useState('open');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [busy, setBusy] = useState(false);

  function handleUseLocation() {
    if (!navigator.geolocation) {
      onError('Geolocation unavailable on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
      },
      () => onError('Could not read device location.'),
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      onError('Enter valid numeric latitude and longitude.');
      return;
    }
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
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} style={{ marginBottom: 14 }}>
      <input
        style={inputStyle}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="Report label (e.g. Gate blocked)"
        required
      />
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <select
          style={{ ...inputStyle, marginBottom: 0, flex: 1 }}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="open">Open</option>
          <option value="hazard">Hazard</option>
          <option value="clear">Clear</option>
        </select>
        <button type="button" style={{ ...btnStyle, background: '#475569' }} onClick={handleUseLocation}>
          Use my location
        </button>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          style={inputStyle}
          value={lat}
          onChange={(e) => setLat(e.target.value)}
          placeholder="Latitude"
          required
        />
        <input
          style={inputStyle}
          value={lng}
          onChange={(e) => setLng(e.target.value)}
          placeholder="Longitude"
          required
        />
      </div>
      <button style={btnStyle} type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Add report'}
      </button>
    </form>
  );
}
