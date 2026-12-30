import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi, ensureVideoStarted } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L7: switching drones changes the actual video stream track', async ({ page }) => {
  await ensureVideoStarted('drone-1');
  await ensureVideoStarted('drone-2');
  await page.setViewportSize({ width: 1280, height: 800 });
  await createIncidentViaUi(page, `L7-Run-${Date.now()}`);

  const videoState = page.locator('span', { hasText: /^Video:/ }).first();
  await expect(videoState.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });

  const getTrackId = () =>
    page.evaluate(() => {
      const v = document.querySelector('video');
      const track = v?.srcObject?.getVideoTracks?.()[0];
      return track ? track.id : null;
    });

  const track1 = await getTrackId();
  expect(track1).toBeTruthy();

  // Switch to Drone 2
  const selector = page.getByRole('combobox').filter({ has: page.getByRole('option', { name: 'Drone 2' }) });
  await selector.selectOption('drone-2');

  await expect(videoState.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect.poll(getTrackId, { timeout: 10_000 }).not.toBe(track1);
});
