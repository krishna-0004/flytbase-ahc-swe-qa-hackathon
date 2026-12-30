import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi } from './helpers.js';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';
const TOLERANCE_DEG = 0.001; // ~111 m

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L6: every drone marker (window.__mapState) matches simulator positions within tolerance', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await createIncidentViaUi(page, `L6-Run-${Date.now()}`);

  const simRes = await fetch(`${API_URL}/api/control/state`);
  expect(simRes.ok).toBe(true);
  const sim = await simRes.json();
  const droneIds = Object.keys(sim.drones);
  expect(droneIds.length).toBeGreaterThan(0);

  // Wait for window.__mapState() to contain every simulator drone
  await expect
    .poll(async () => {
      const state = await page.evaluate(() => (typeof window.__mapState === 'function' ? window.__mapState() : []));
      return droneIds.every((id) => state.some((e) => e.id === `drone:${id}` && e.type === 'drone'));
    }, { timeout: 15_000 })
    .toBe(true);

  const mapState = await page.evaluate(() => window.__mapState());
  const latestSim = await (await fetch(`${API_URL}/api/control/state`)).json();

  for (const id of droneIds) {
    const simDrone = latestSim.drones[id];
    const mapDrone = mapState.find((e) => e.id === `drone:${id}`);
    expect(simDrone, `simulator drone ${id}`).toBeTruthy();
    expect(mapDrone, `map marker drone:${id}`).toBeTruthy();
    expect(Math.abs(mapDrone.lat - simDrone.latitude), `${id} lat mismatch`).toBeLessThanOrEqual(TOLERANCE_DEG);
    expect(Math.abs(mapDrone.lng - simDrone.longitude), `${id} lng mismatch`).toBeLessThanOrEqual(TOLERANCE_DEG);
  }
});
