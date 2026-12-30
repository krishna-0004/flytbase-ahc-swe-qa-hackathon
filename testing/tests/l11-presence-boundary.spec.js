import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L11: disconnected guest shows on owner roster and boundary change propagates live', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const owner = await ownerCtx.newPage();
  const guest = await guestCtx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(owner, `L11-Pres-${Date.now()}`);
    await guest.goto(inviteUrl);
    await guest.getByPlaceholder('Enter your name').fill('Signal Guest');
    await guest.getByRole('button', { name: 'Join incident' }).click();
    await expect(guest.getByText('Joined as')).toBeVisible({ timeout: 10_000 });
    await expect(
      owner.getByRole('listitem').filter({ hasText: 'Signal Guest' }).getByText(/Connected/i),
    ).toBeVisible({ timeout: 10_000 });

    // Owner sets an incident boundary by clicking 3 points on the map canvas
    await owner.getByRole('button', { name: 'Set Boundary' }).click();
    const mapBox = await owner.locator('.cesium-viewer canvas').first().boundingBox();
    expect(mapBox).toBeTruthy();
    await owner.mouse.click(mapBox.x + mapBox.width * 0.35, mapBox.y + mapBox.height * 0.35);
    await owner.mouse.click(mapBox.x + mapBox.width * 0.65, mapBox.y + mapBox.height * 0.35);
    await owner.mouse.click(mapBox.x + mapBox.width * 0.5, mapBox.y + mapBox.height * 0.65);
    await owner.getByRole('button', { name: /Finish/i }).click();

    await expect
      .poll(async () => {
        const state = await guest.evaluate(() => (typeof window.__mapState === 'function' ? window.__mapState() : []));
        return state.some((e) => e.type === 'boundary' || e.type === 'shape' || String(e.id).startsWith('shape:'));
      }, { timeout: 10_000 })
      .toBe(true);

    // Disconnect guest -> owner roster must show Disconnected
    await guestCtx.setOffline(true);
    await expect(
      owner.getByRole('listitem').filter({ hasText: 'Signal Guest' }).getByText(/Disconnected/i),
    ).toBeVisible({ timeout: 15_000 });
  } finally {
    await guestCtx.setOffline(false).catch(() => undefined);
    await ownerCtx.close();
    await guestCtx.close();
  }
});
