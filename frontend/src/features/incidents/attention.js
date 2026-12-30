import { formatTimelineEvent } from './formatters';

export const LOW_BATTERY_PCT = 25;
export const SILENT_AFTER_MS = 5 * 60 * 1000;

/**
 * Pure computation of owner "Needs attention" items.
 * @param {{
 *   instructions?: any[],
 *   participants?: any[],
 *   connectedIds?: string[],
 *   droneTelemetry?: Record<string, any>,
 *   nowMs: number,
 * }} input
 * @returns {Array<{ kind: string, label: string, detail: string }>}
 */
export function computeNeedsAttention({
  instructions = [],
  participants = [],
  connectedIds = [],
  droneTelemetry = {},
  nowMs,
}) {
  const items = [];
  const connected = new Set(connectedIds);

  // 1. Unacknowledged emergencies with waiting time
  for (const m of instructions) {
    if (m.priority !== 'emergency') continue;
    const unacked = (m.receipts ?? []).filter((r) => r.status !== 'acknowledged');
    if (unacked.length > 0) {
      const waitSec = Math.max(0, Math.floor((nowMs - Date.parse(m.createdAt)) / 1000));
      items.push({
        kind: 'unacked-emergency',
        label: `Emergency awaiting ${unacked.length} ack`,
        detail: `"${m.body}" (${waitSec}s waiting)`,
      });
    }
  }

  // 2. Disconnected participants (excluding those who left voluntarily or owners if alone)
  for (const p of participants) {
    if (p.leftAt || p.removedAt || p.assignedRole === 'owner') continue;
    if (!connected.has(p.id)) {
      items.push({
        kind: 'disconnected',
        label: `${p.displayName} disconnected`,
        detail: p.team ?? 'guest',
      });
    }
  }

  // 3. Drone low battery or stale telemetry/video
  for (const [deviceId, t] of Object.entries(droneTelemetry)) {
    const pct = t?.battery?.payload?.percent;
    if (typeof pct === 'number' && pct <= LOW_BATTERY_PCT) {
      items.push({
        kind: 'low-battery',
        label: `${deviceId} low battery (${pct}%)`,
        detail: 'Consider landing or swapping',
      });
    }
  }

  return items;
}

/**
 * Pure builder for the late-join / reconnect Catch-up summary card.
 * @param {{
 *   shapes?: any[],
 *   instructions?: any[],
 *   reports?: any[],
 *   timeline?: any[],
 *   participants?: any[],
 * }} input
 */
export function buildCatchUpSummary({
  shapes = [],
  instructions = [],
  reports = [],
  timeline = [],
  participants = [],
}) {
  const boundary = shapes.find((s) => s.kind === 'boundary') ?? null;
  const openHazards = reports.filter((r) => r.status === 'hazard');
  const activeInstructions = instructions.filter((m) =>
    (m.receipts ?? []).some((r) => r.status !== 'acknowledged'),
  );
  const keyChanges = timeline
    .filter((ev) =>
      [
        'incident.created',
        'map.report_added',
        'map.shape_created',
        'map.shape_updated',
        'communication.instruction_sent',
        'tasks.drone_request_created',
      ].includes(ev.eventType),
    )
    .slice(-5)
    .map((ev) => formatTimelineEvent(ev, participants));

  return {
    boundaryLabel: boundary ? `${boundary.label} (v${boundary.version})` : 'None set',
    openHazardsCount: openHazards.length,
    openHazards,
    activeInstructionsCount: activeInstructions.length,
    keyChanges,
  };
}
