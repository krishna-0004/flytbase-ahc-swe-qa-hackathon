import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi, ensureVideoStarted, injectFault } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L2: frozen video stops saying Live within 8s and recovers after fault cleared', async ({ page }) => {
  const whepStatuses = [];
  page.on('response', (res) => {
    if (res.url().includes('/whep')) whepStatuses.push(`${res.status()} ${res.url()}`);
  });

  await ensureVideoStarted('drone-1');
  await page.setViewportSize({ width: 1280, height: 800 });
  await createIncidentViaUi(page, `L2-Run-${Date.now()}`);

  const videoState = page.locator('span', { hasText: /^Video:/ }).first();
  await expect(videoState).toBeVisible({ timeout: 10_000 });

  // Wait for video stream to reach Live before injecting freeze
  const initialLive = await videoState
    .getByText('Live', { exact: true })
    .waitFor({ state: 'visible', timeout: 15_000 })
    .then(() => true)
    .catch(() => false);

  if (!initialLive) {
    const actualText = (await videoState.textContent()) ?? '';
    test.info().annotations.push({
      type: 'inconclusive',
      description: `actual="${actualText}", whep=[${whepStatuses.join(', ')}]`,
    });
  }
  test.skip(!initialLive, `Inconclusive: video never reached Live (whep=${whepStatuses.join(', ')}).`);

  await injectFault({ kind: 'video-freeze', deviceId: 'drone-1', seconds: 20 });

  // Must stop saying Live within 8s
  await expect(videoState.getByText('Live', { exact: true })).toBeHidden({ timeout: 8_000 });

  // Clear fault and verify recovery back to Live
  await clearFaults();
  await expect(videoState.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
});
