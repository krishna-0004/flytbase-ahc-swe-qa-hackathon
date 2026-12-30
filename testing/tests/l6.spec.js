import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi } from './helpers.js';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';
const TOLERANCE_DEG = 0.001; // ~111 m

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L6: map markers (window.__mapState) match simulator positions within tolerance', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await createIncidentViaUi(page, `L6-Run-${Date.now()}`);

  // Wait for window.__mapState() to contain drone-1
  await expect
    .poll(async () => {
      const state = await page.evaluate(() => (typeof window.__mapState === 'function' ? window.__mapState() : []));
      return state.some((e) => e.id === 'drone:drone-1' && e.type === 'drone');
    }, { timeout: 15_000 })
    .toBe(true);

  const mapState = await page.evaluate(() => window.__mapState());
  const simRes = await fetch(`${API_URL}/api/control/state`);
  expect(simRes.ok).toBe(true);
  const sim = await simRes.json();

  const simDrone = sim.drones['drone-1'];
  const mapDrone = mapState.find((e) => e.id === 'drone:drone-1');
  expect(simDrone).toBeTruthy();
  expect(mapDrone).toBeTruthy();

  expect(Math.abs(mapDrone.lat - simDrone.latitude)).toBeLessThanOrEqual(TOLERANCE_DEG);
  expect(Math.abs(mapDrone.lng - simDrone.longitude)).toBeLessThanOrEqual(TOLERANCE_DEG);
});
