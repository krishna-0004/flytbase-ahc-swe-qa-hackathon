import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L8: guest cannot act after incident is closed', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const ownerPage = await ownerCtx.newPage();
  const guestPage = await guestCtx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(ownerPage, `L8-Run-${Date.now()}`);
    await guestPage.goto(inviteUrl);
    await guestPage.getByPlaceholder('Enter your name').fill('Closing Guest');
    await guestPage.getByRole('button', { name: 'Join incident' }).click();
    await expect(guestPage.getByText('Joined as')).toBeVisible({ timeout: 10_000 });

    // Owner closes incident (with confirmation)
    await ownerPage.getByRole('button', { name: 'Close incident' }).click();
    await ownerPage.getByRole('button', { name: 'Confirm' }).click();
    await expect(ownerPage.getByText('closed', { exact: true })).toBeVisible({ timeout: 10_000 });

    // Guest sees closed message and write controls are gone
    await expect(guestPage.getByText('This incident has been closed. Your access has ended.')).toBeVisible({
      timeout: 10_000,
    });
    await expect(guestPage.getByRole('button', { name: 'Add report' })).toHaveCount(0);
    await expect(guestPage.getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);

    // Reopening the invite URL must reject joining
    const secondPage = await guestCtx.newPage();
    await secondPage.goto(inviteUrl);
    await expect(secondPage.getByText(/closed|expired|revoked/i)).toBeVisible({ timeout: 10_000 });
    await expect(secondPage.getByRole('button', { name: 'Join incident' })).toHaveCount(0);
  } finally {
    await ownerCtx.close();
    await guestCtx.close();
  }
});
