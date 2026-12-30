/**
 * Pure presentation formatters for plain-English timeline, friendly telemetry labels, and distance checks.
 */

const R_KM = 6371;
const toRad = (d) => (d * Math.PI) / 180;

/**
 * Great-circle distance in kilometres between two lat/lng points.
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number}
 */
export function distanceKm(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Resolves a human-readable actor name from the participant roster.
 * @param {object} ev
 * @param {any[]} participants
 * @returns {string}
 */
function resolveActorName(ev, participants = []) {
  if (ev.actorName) return ev.actorName;
  const match = participants.find((p) => p.id === ev.actorId);
  if (match?.displayName) return match.displayName;
  if (ev.payload?.displayName) return ev.payload.displayName;
  return 'Someone';
}

/**
 * Converts a timeline event into plain English with participant names (no raw event codes).
 * @param {object} ev
 * @param {any[]} participants
 * @returns {string}
 */
export function formatTimelineEvent(ev, participants = []) {
  const actor = resolveActorName(ev, participants);
  const p = ev.payload ?? {};

  switch (ev.eventType) {
    case 'incident.created':
      return `${actor} started the incident${p.name ? ` "${p.name}"` : ''}`;
    case 'incident.closed':
      return `${actor} closed the incident`;
    case 'participant.joined':
      return `${p.displayName ?? actor} joined${p.team ? ` (${p.team})` : ''}`;
    case 'participant.connected':
      return `${actor} connected`;
    case 'participant.disconnected':
      return `${actor} lost connection`;
    case 'participant.reconnected':
      return `${actor} reconnected`;
    case 'participant.left':
      return `${p.displayName ?? actor} left the incident`;
    case 'map.report_added':
      return `${actor} reported "${p.label ?? 'point'}"${p.status ? ` (${p.status})` : ''}`;
    case 'map.location_updated':
      return `${actor} updated their location`;
    case 'map.shape_created':
      return `${actor} added ${p.kind ?? 'shape'} "${p.label ?? ''}"`.trim();
    case 'map.shape_updated':
      return `${actor} updated ${p.kind ?? 'shape'} "${p.label ?? ''}" (v${p.version ?? '?'})`.trim();
    case 'communication.instruction_sent':
      return `${actor} sent ${p.priority === 'emergency' ? 'an emergency instruction' : 'a message'}${p.body ? `: "${p.body}"` : ''}`;
    case 'communication.instruction_acknowledged':
      return `${actor} acknowledged an instruction`;
    case 'communication.instruction_assigned_late':
      return `${actor} received an active instruction on join`;
    default:
      return `${actor} updated the incident`;
  }
}

const FRIENDLY_LABELS = {
  'heartbeat.link_quality': { label: 'Link quality', unit: '%' },
  'battery.percent': { label: 'Battery', unit: '%' },
  'battery.temperature': { label: 'Battery temp', unit: '°C' },
};

/**
 * Formats generic telemetry keys into friendly labels with units.
 * @param {string} key
 * @param {string | number | boolean} value
 * @returns {{ label: string, value: string }}
 */
export function formatTelemetryLabel(key, value) {
  const known = FRIENDLY_LABELS[key];
  if (known) {
    return { label: known.label, value: `${value}${known.unit}` };
  }
  const clean = key
    .replace(/^[^.]+\./, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return { label: clean, value: String(value) };
}
