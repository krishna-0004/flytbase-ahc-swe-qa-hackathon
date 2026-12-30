import { describe, expect, it } from 'vitest';
import { buildCatchUpSummary, computeNeedsAttention } from './attention';

describe('attention and catch-up rules', () => {
  it('flags unacknowledged emergencies, disconnected guests, and low-battery drones', () => {
    const now = Date.parse('2026-12-30T10:00:30.000Z');
    const items = computeNeedsAttention({
      instructions: [
        {
          id: 'm1',
          priority: 'emergency',
          body: 'Clear gate',
          createdAt: '2026-12-30T10:00:00.000Z',
          receipts: [{ participantId: 'g1', status: 'delivered' }],
        },
      ],
      participants: [
        { id: 'o1', displayName: 'Cmdr', assignedRole: 'owner' },
        { id: 'g1', displayName: 'Krishna', assignedRole: 'guest', team: 'Fire' },
        { id: 'g2', displayName: 'Bob', assignedRole: 'guest', leftAt: '2026-12-30T09:59:00.000Z' },
      ],
      connectedIds: ['o1'],
      droneTelemetry: {
        'drone-1': { battery: { payload: { percent: 18 } } },
      },
      nowMs: now,
    });

    expect(items.map((i) => i.kind)).toEqual([
      'unacked-emergency',
      'disconnected',
      'low-battery',
    ]);
    expect(items[0].detail).toContain('30s waiting');
  });

  it('builds catch-up summary with boundary, hazards, active instructions, and key changes', () => {
    const summary = buildCatchUpSummary({
      shapes: [{ id: 's1', kind: 'boundary', label: 'Perimeter', version: 2 }],
      reports: [{ id: 'r1', label: 'Smoke', status: 'hazard' }],
      instructions: [{ id: 'm1', body: 'Stay back', receipts: [{ status: 'pending' }] }],
      timeline: [{ eventType: 'map.report_added', actorId: 'g1', payload: { label: 'Smoke', status: 'hazard' } }],
      participants: [{ id: 'g1', displayName: 'Krishna' }],
    });

    expect(summary.boundaryLabel).toBe('Perimeter (v2)');
    expect(summary.openHazardsCount).toBe(1);
    expect(summary.activeInstructionsCount).toBe(1);
    expect(summary.keyChanges).toEqual(['Krishna reported "Smoke" (hazard)']);
  });
});
