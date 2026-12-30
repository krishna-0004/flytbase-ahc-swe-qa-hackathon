import { expect, test } from '@playwright/test';
import { assertFingerReachable, clearFaults, createIncidentViaUi } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L5: late joiner sees existing reports, instructions, and event timeline', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const lateCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const ownerPage = await ownerCtx.newPage();
  const latePage = await lateCtx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(ownerPage, `L5-Run-${Date.now()}`);

    // Owner posts a report BEFORE late joiner arrives
    const reportLabel = `Staging cone ${Date.now()}`;
    await ownerPage.getByPlaceholder('Report label (e.g. Gate blocked)').fill(reportLabel);
    await ownerPage.getByPlaceholder('Latitude').fill('18.5615');
    await ownerPage.getByPlaceholder('Longitude').fill('73.6948');
    await ownerPage.getByRole('button', { name: 'Add report' }).click();
    await expect(ownerPage.locator('li', { hasText: reportLabel })).toHaveCount(1, { timeout: 10_000 });

    // Owner sends an instruction BEFORE late joiner arrives
    const instructionText = `Check sector ${Date.now()}`;
    await ownerPage.getByPlaceholder('e.g. Clear north gate immediately').fill(instructionText);
    await ownerPage.getByRole('button', { name: 'Send to everyone' }).click();
    await expect(ownerPage.getByText(instructionText)).toBeVisible({ timeout: 10_000 });

    // Late joiner arrives
    await latePage.goto(inviteUrl);
    await latePage.getByPlaceholder('Enter your name').fill('Late Responder');
    await latePage.getByRole('button', { name: 'Join incident' }).click();
    await expect(latePage.getByText('Joined as')).toBeVisible({ timeout: 10_000 });

    // Must see existing report, timeline entries, AND the outstanding instruction pinned with Acknowledge
    await expect(latePage.locator('li', { hasText: reportLabel })).toHaveCount(1, { timeout: 10_000 });
    await expect(latePage.getByText('map.report_added')).toBeVisible({ timeout: 10_000 });
    await expect(latePage.getByText('communication.instruction_sent')).toBeVisible({ timeout: 10_000 });
    await expect(latePage.getByText(instructionText)).toBeVisible({ timeout: 10_000 });
    const ackBtn = latePage.getByRole('button', { name: 'Acknowledge' });
    await expect(ackBtn).toBeVisible({ timeout: 10_000 });
    await assertFingerReachable(ackBtn);
  } finally {
    await ownerCtx.close();
    await lateCtx.close();
  }
});
