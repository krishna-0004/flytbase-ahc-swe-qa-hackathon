import { expect, test } from '@playwright/test';
import { assertFingerReachable, clearFaults, createIncidentViaUi } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L1: double-click Join creates one participant and phone viewport can Acknowledge', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const ownerPage = await ownerCtx.newPage();
  const guestPage = await phoneCtx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(ownerPage, `L1-Run-${Date.now()}`);

    await guestPage.goto(inviteUrl);
    await guestPage.getByPlaceholder('Enter your name').fill('Phone Responder');
    const joinBtn = guestPage.getByRole('button', { name: 'Join incident' });
    await joinBtn.dblclick();

    await expect(guestPage.getByText('Joined as')).toBeVisible({ timeout: 10_000 });
    await expect(ownerPage.getByRole('heading', { name: 'Roster (2)' })).toBeVisible({ timeout: 10_000 });
    await expect(ownerPage.getByText('Phone Responder')).toHaveCount(1);

    // Owner sends emergency instruction
    await ownerPage.getByPlaceholder('e.g. Clear north gate immediately').fill('Move to staging area');
    await ownerPage.getByRole('button', { name: 'Send to everyone' }).click();

    // Phone viewport must see and tap Acknowledge with no horizontal overflow and finger reachability
    const ackBtn = guestPage.getByRole('button', { name: 'Acknowledge' });
    await expect(ackBtn).toBeVisible({ timeout: 10_000 });
    await assertFingerReachable(ackBtn);
    const hasOverflow = await guestPage.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasOverflow).toBe(false);

    await ackBtn.click();
    await expect(ackBtn).toBeHidden({ timeout: 10_000 });
    await expect(
      ownerPage.getByRole('listitem').filter({ hasText: 'Phone Responder' }).getByText('acknowledged', { exact: true }),
    ).toBeVisible({ timeout: 10_000 });
  } finally {
    await ownerCtx.close();
    await phoneCtx.close();
  }
});

test('L1 regression: stale recovery snapshot does not overwrite live roster join', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const ownerPage = await ownerCtx.newPage();
  const guestPage = await phoneCtx.newPage();

  try {
    // Delay the first recovery response so the live incident:roster event arrives first.
    let delayed = false;
    await ownerPage.route('**/api/incidents/*/recovery', async (route) => {
      if (!delayed) {
        delayed = true;
        const response = await route.fetch();
        await new Promise((r) => setTimeout(r, 800));
        await route.fulfill({ response });
      } else {
        await route.continue();
      }
    });

    const inviteUrl = await createIncidentViaUi(ownerPage, `L1-Race-${Date.now()}`);
    await guestPage.goto(inviteUrl);
    await guestPage.getByPlaceholder('Enter your name').fill('Phone Responder');
    await guestPage.getByRole('button', { name: 'Join incident' }).click();

    await expect(guestPage.getByText('Joined as')).toBeVisible({ timeout: 10_000 });
    await expect(ownerPage.getByRole('heading', { name: 'Roster (2)' })).toBeVisible({ timeout: 10_000 });
    // Wait past the delayed stale recovery response and verify Phone Responder is still present.
    await ownerPage.waitForTimeout(1200);
    await expect(ownerPage.getByRole('heading', { name: 'Roster (2)' })).toBeVisible();
    await expect(ownerPage.getByText('Phone Responder')).toHaveCount(1);
  } finally {
    await ownerCtx.close();
    await phoneCtx.close();
  }
});
