import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L3: offline guest gets missed instruction once on reconnect and closing ends access', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const ownerPage = await ownerCtx.newPage();
  const guestPage = await guestCtx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(ownerPage, `L3-Run-${Date.now()}`);

    await guestPage.goto(inviteUrl);
    await guestPage.getByPlaceholder('Enter your name').fill('Field Guest');
    await guestPage.getByRole('button', { name: 'Join incident' }).click();
    await expect(guestPage.getByText('Joined as')).toBeVisible({ timeout: 10_000 });
    await expect(ownerPage.getByRole('heading', { name: 'Roster (2)' })).toBeVisible({ timeout: 10_000 });

    // Disconnect guest network before owner sends instruction
    await guestCtx.setOffline(true);

    const instructionText = `Evacuate sector ${Date.now()}`;
    await ownerPage.getByPlaceholder('e.g. Clear north gate immediately').fill(instructionText);
    await ownerPage.getByRole('button', { name: 'Send to everyone' }).click();
    await expect(ownerPage.getByText(instructionText, { exact: true })).toBeVisible({ timeout: 10_000 });

    // Reconnect guest -> must receive missed instruction ONCE (pinned alert + single Messages entry)
    await guestCtx.setOffline(false);
    await expect(
      guestPage.getByRole('region', { name: 'Messages' }).getByText(instructionText, { exact: true }),
    ).toHaveCount(1, { timeout: 15_000 });
    await expect(
      guestPage.getByRole('alert').getByText(instructionText, { exact: true }),
    ).toBeVisible({ timeout: 15_000 });

    // Owner closes incident (with confirmation) -> guest access ends
    await ownerPage.getByRole('button', { name: 'Close incident' }).click();
    await ownerPage.getByRole('button', { name: 'Confirm' }).click();
    await expect(ownerPage.getByText('closed', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(guestPage.getByText('This incident has been closed. Your access has ended.')).toBeVisible({
      timeout: 10_000,
    });
  } finally {
    await guestCtx.setOffline(false).catch(() => undefined);
    await ownerCtx.close();
    await guestCtx.close();
  }
});
