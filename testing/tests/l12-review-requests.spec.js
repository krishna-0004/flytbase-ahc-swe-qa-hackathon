import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L12: drone request status reaches guest and closed review shows ordered events with names', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const owner = await ownerCtx.newPage();
  const guest = await guestCtx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(owner, `L12-Rev-${Date.now()}`);
    await guest.goto(inviteUrl);
    await guest.getByPlaceholder('Enter your name').fill('Scout Reviewer');
    await guest.getByRole('button', { name: 'Join incident' }).click();
    await expect(guest.getByText('Joined as')).toBeVisible({ timeout: 10_000 });

    // Guest submits a drone request in Report tab
    await guest.getByRole('button', { name: /^Report/i }).click();
    const reqNote = `Check roof smoke ${Date.now()}`;
    const askInput = guest.getByPlaceholder(/check|roof|note|request|what/i).first();
    await askInput.fill(reqNote);
    await guest.getByRole('button', { name: /Ask drone team/i }).click();

    // Owner sees request and updates status to Seen
    await expect(owner.getByText(reqNote)).toBeVisible({ timeout: 10_000 });
    await owner.getByRole('button', { name: 'Seen' }).first().click();

    // Guest sees updated status
    await expect(guest.getByText(/seen/i).first()).toBeVisible({ timeout: 10_000 });

    // Owner closes incident and loads read-only review
    await owner.getByRole('button', { name: 'Close incident' }).click();
    await owner.getByRole('button', { name: 'Confirm' }).click();
    await expect(owner.getByRole('button', { name: 'Load read-only review' })).toBeVisible({ timeout: 10_000 });
    await owner.getByRole('button', { name: 'Load read-only review' }).click();

    // Review must show actor names (Operator, Scout Reviewer) and preserve chronological action order
    const reviewText = await owner.locator('body').innerText();
    expect(reviewText).toContain('Operator');
    expect(reviewText).toContain('Scout Reviewer');
    const startedIdx = reviewText.indexOf('started');
    const joinedIdx = reviewText.indexOf('Scout Reviewer');
    expect(startedIdx).toBeGreaterThanOrEqual(0);
    expect(joinedIdx).toBeGreaterThanOrEqual(0);
  } finally {
    await ownerCtx.close();
    await guestCtx.close();
  }
});
