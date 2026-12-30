/**
 * Pure freshness classification rules for M3 telemetry and video streams.
 *
 * States: 'Live' | 'Delayed' | 'Stale' | 'Disconnected' | 'Unavailable'
 */

export const VIDEO_DELAYED_MS = 2000;
export const VIDEO_STALE_MS = 5000;

/**
 * Classifies telemetry freshness relative to its expected period T.
 * - Disconnected: socket is not connected.
 * - Unavailable: no reading received yet.
 * - Delayed: age > 2 * T.
 * - Stale: age > 5 * T.
 * - Live: otherwise.
 * @param {{ socketConnected: boolean, lastAt: number | null, periodMs: number, nowMs: number }} input
 * @returns {{ state: 'Live' | 'Delayed' | 'Stale' | 'Disconnected' | 'Unavailable', ageMs: number | null }}
 */
export function evaluateTelemetryFreshness({ socketConnected, lastAt, periodMs, nowMs }) {
  if (!socketConnected) {
    return { state: 'Disconnected', ageMs: lastAt == null ? null : Math.max(0, nowMs - lastAt) };
  }
  if (lastAt == null) {
    return { state: 'Unavailable', ageMs: null };
  }
  const ageMs = Math.max(0, nowMs - lastAt);
  if (ageMs > 5 * periodMs) return { state: 'Stale', ageMs };
  if (ageMs > 2 * periodMs) return { state: 'Delayed', ageMs };
  return { state: 'Live', ageMs };
}

/**
 * Classifies video freshness purely from real decoded frame progress, NOT socket state.
 * - Unavailable: stream disabled or no frame rendered yet.
 * - Delayed: time since last frame > 2s.
 * - Stale: time since last frame > 5s.
 * - Live: otherwise.
 * @param {{ enabled: boolean, lastFrameAt: number | null, nowMs: number }} input
 * @returns {{ state: 'Live' | 'Delayed' | 'Stale' | 'Disconnected' | 'Unavailable', ageMs: number | null }}
 */
export function evaluateVideoFreshness({ enabled, lastFrameAt, nowMs }) {
  if (!enabled || lastFrameAt == null) {
    return { state: 'Unavailable', ageMs: null };
  }
  const ageMs = Math.max(0, nowMs - lastFrameAt);
  if (ageMs > VIDEO_STALE_MS) return { state: 'Stale', ageMs };
  if (ageMs > VIDEO_DELAYED_MS) return { state: 'Delayed', ageMs };
  return { state: 'Live', ageMs };
}

/**
 * Formats an age in milliseconds for compact UI display.
 * @param {number | null} ageMs
 * @returns {string}
 */
export function formatAgeMs(ageMs) {
  if (ageMs == null) return '—';
  const sec = ageMs / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s ago`;
  return `${Math.floor(sec / 60)}m ago`;
}
