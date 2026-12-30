import { describe, expect, it } from 'vitest';
import { distanceKm, formatTelemetryLabel, formatTimelineEvent } from './formatters';

describe('incident formatters', () => {
  it('formats timeline events in plain English with names and no raw event codes', () => {
    const participants = [
      { id: 'p1', displayName: 'Krishna' },
      { id: 'p2', displayName: 'Cmdr' },
    ];
    expect(formatTimelineEvent({ eventType: 'participant.joined', actorId: 'p1', payload: { displayName: 'Krishna', team: 'Fire' } }, participants))
      .toBe('Krishna joined (Fire)');
    expect(formatTimelineEvent({ eventType: 'map.report_added', actorId: 'p1', payload: { label: 'Gate blocked', status: 'hazard' } }, participants))
      .toBe('Krishna reported "Gate blocked" (hazard)');
    expect(formatTimelineEvent({ eventType: 'communication.instruction_sent', actorId: 'p2', payload: { priority: 'emergency', body: 'Hold line' } }, participants))
      .toBe('Cmdr sent an emergency instruction: "Hold line"');
    expect(formatTimelineEvent({ eventType: 'participant.left', actorId: 'p1', payload: { displayName: 'Krishna' } }, participants))
      .toBe('Krishna left the incident');
  });

  it('formats telemetry labels with friendly names and units', () => {
    expect(formatTelemetryLabel('heartbeat.link_quality', 100)).toEqual({
      label: 'Link quality',
      value: '100%',
    });
    expect(formatTelemetryLabel('battery.temperature', 30)).toEqual({
      label: 'Battery temp',
      value: '30°C',
    });
  });

  it('computes Haversine distance in km for the >20 km warning', () => {
    expect(distanceKm(18.56, 73.69, 18.56, 73.69)).toBeCloseTo(0, 3);
    expect(distanceKm(18.56, 73.69, 18.80, 73.69)).toBeGreaterThan(20);
  });
});
