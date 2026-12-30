import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi, injectFault } from './helpers.js';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L9: drone telemetry matches control API and stops saying Live when sim is offline', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await createIncidentViaUi(page, `L9-Sim-${Date.now()}`);

  const sim = await (await fetch(`${API_URL}/api/control/state`)).json();
  const d1 = sim.drones['drone-1'];
  expect(d1).toBeTruthy();

  // Battery, position, and flight state must match simulator control API
  await expect(page.getByText(`Battery: ${Math.round(d1.battery)}%`)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(`Pos: ${d1.latitude.toFixed(5)}, ${d1.longitude.toFixed(5)}`)).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByText(new RegExp(`Flight:\\s*${d1.status}`, 'i'))).toBeVisible({ timeout: 10_000 });

  const batteryState = page.locator('div', { hasText: /^Battery:.*State:/ }).first();
  await expect(batteryState.getByText('Live', { exact: true })).toBeVisible({ timeout: 10_000 });

  // Inject sim-offline fault -> telemetry state must stop saying Live
  await injectFault({ kind: 'sim-offline', seconds: 20 });
  await expect(batteryState.getByText('Live', { exact: true })).toBeHidden({ timeout: 12_000 });

  // Clear fault -> recovers to Live
  await clearFaults();
  await expect(batteryState.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
});
