import { describe, expect, it } from 'vitest';
import {
  evaluateTelemetryFreshness,
  evaluateVideoFreshness,
  formatAgeMs,
} from './freshness';
import { formatElapsed } from './shared';
import { extractExtraTelemetryFields } from './DronePanel';

describe('freshness rules', () => {
  it('evaluates telemetry states using 2xT and 5xT thresholds', () => {
    const now = 10_000;
    const T = 1000;

    expect(evaluateTelemetryFreshness({ socketConnected: false, lastAt: now - 100, periodMs: T, nowMs: now }))
      .toEqual({ state: 'Disconnected', ageMs: 100 });
    expect(evaluateTelemetryFreshness({ socketConnected: true, lastAt: null, periodMs: T, nowMs: now }))
      .toEqual({ state: 'Unavailable', ageMs: null });
    expect(evaluateTelemetryFreshness({ socketConnected: true, lastAt: now - 1500, periodMs: T, nowMs: now }))
      .toEqual({ state: 'Live', ageMs: 1500 });
    expect(evaluateTelemetryFreshness({ socketConnected: true, lastAt: now - 2500, periodMs: T, nowMs: now }))
      .toEqual({ state: 'Delayed', ageMs: 2500 });
    expect(evaluateTelemetryFreshness({ socketConnected: true, lastAt: now - 5100, periodMs: T, nowMs: now }))
      .toEqual({ state: 'Stale', ageMs: 5100 });
  });

  it('evaluates video states strictly from frame progress (>2s Delayed, >5s Stale)', () => {
    const now = 20_000;

    expect(evaluateVideoFreshness({ enabled: false, lastFrameAt: now - 100, nowMs: now }))
      .toEqual({ state: 'Unavailable', ageMs: null });
    expect(evaluateVideoFreshness({ enabled: true, lastFrameAt: null, nowMs: now }))
      .toEqual({ state: 'Unavailable', ageMs: null });
    expect(evaluateVideoFreshness({ enabled: true, lastFrameAt: now - 1000, nowMs: now }))
      .toEqual({ state: 'Live', ageMs: 1000 });
    expect(evaluateVideoFreshness({ enabled: true, lastFrameAt: now - 2500, nowMs: now }))
      .toEqual({ state: 'Delayed', ageMs: 2500 });
    expect(evaluateVideoFreshness({ enabled: true, lastFrameAt: now - 5200, nowMs: now }))
      .toEqual({ state: 'Stale', ageMs: 5200 });
  });

  it('formats ages compactly', () => {
    expect(formatAgeMs(null)).toBe('—');
    expect(formatAgeMs(1200)).toBe('1.2s ago');
    expect(formatAgeMs(12000)).toBe('12s ago');
    expect(formatAgeMs(125000)).toBe('2m ago');
  });

  it('formats incident elapsed time accurately while active and stopped at closure', () => {
    const start = '2026-12-30T10:00:00.000Z';
    expect(formatElapsed(start, null, Date.parse('2026-12-30T10:02:05.000Z'))).toBe('02:05');
    expect(formatElapsed(start, '2026-12-30T11:01:02.000Z', Date.parse('2026-12-30T12:00:00.000Z'))).toBe('01:01:02');
  });

  it('extracts unknown telemetry fields generically including link_quality', () => {
    const extras = extractExtraTelemetryFields({
      heartbeat: { payload: { connected: true, system_time: 1, device_heartbeat_timestamp: 1, link_quality: 94 } },
      custom_sensor: { payload: 'OK' },
    });
    expect(extras).toEqual([
      { key: 'heartbeat.link_quality', value: '94' },
      { key: 'custom_sensor', value: 'OK' },
    ]);
  });
});
