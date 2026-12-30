import { expect, test } from '@playwright/test';
import { clearFaults, createIncidentViaUi } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L10: private and team messages never leak, and Leave ends guest access', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const fireCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const medCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const owner = await ownerCtx.newPage();
  const fire = await fireCtx.newPage();
  const med = await medCtx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(owner, `L10-Scope-${Date.now()}`);

    await fire.goto(inviteUrl);
    await fire.getByPlaceholder('Enter your name').fill('Fire Alpha');
    await fire.locator('select').first().selectOption({ label: 'Fire' });
    await fire.getByRole('button', { name: 'Join incident' }).click();
    await expect(fire.getByText('Joined as')).toBeVisible({ timeout: 10_000 });

    await med.goto(inviteUrl);
    await med.getByPlaceholder('Enter your name').fill('Med Bravo');
    await med.locator('select').first().selectOption({ label: 'Medical' });
    await med.getByRole('button', { name: 'Join incident' }).click();
    await expect(med.getByText('Joined as')).toBeVisible({ timeout: 10_000 });

    await expect(owner.getByRole('heading', { name: 'Roster (3)' })).toBeVisible({ timeout: 10_000 });

    const audienceSel = owner.getByRole('combobox').filter({ has: owner.getByRole('option', { name: 'Team' }) });
    const msgInput = owner.getByPlaceholder('e.g. Clear north gate immediately');

    // Send Team message to Fire only
    const teamMsg = `Fire-only order ${Date.now()}`;
    await audienceSel.selectOption({ label: 'Team' });
    await owner.getByRole('combobox').filter({ has: owner.getByRole('option', { name: 'Medical' }) }).selectOption('Fire');
    await msgInput.fill(teamMsg);
    await owner.getByRole('button', { name: /Send/i }).click();

    await expect(fire.getByRole('alert').getByText(teamMsg, { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(med.getByText(teamMsg)).toHaveCount(0);

    // Send Private message to Med Bravo only
    const privateMsg = `Med-private order ${Date.now()}`;
    await audienceSel.selectOption({ label: 'Person' });
    await owner.getByRole('combobox').filter({ has: owner.getByRole('option', { name: 'Med Bravo' }) }).selectOption({ label: 'Med Bravo' });
    await msgInput.fill(privateMsg);
    await owner.getByRole('button', { name: /Send/i }).click();

    await expect(med.getByRole('alert').getByText(privateMsg, { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(fire.getByText(privateMsg)).toHaveCount(0);

    // Reload both guests and confirm no cross-team or private leak in recovery
    await fire.reload();
    await med.reload();
    await expect(fire.getByRole('region', { name: 'Messages' }).getByText(teamMsg, { exact: true })).toHaveCount(1, { timeout: 10_000 });
    await expect(fire.getByText(privateMsg)).toHaveCount(0);
    await expect(med.getByRole('region', { name: 'Messages' }).getByText(privateMsg, { exact: true })).toHaveCount(1, { timeout: 10_000 });
    await expect(med.getByText(teamMsg)).toHaveCount(0);

    // Fire Alpha voluntarily leaves -> access ends & owner distinguishes left
    await fire.getByRole('button', { name: 'Leave' }).click();
    await expect(fire.getByRole('heading', { name: 'Access Ended' })).toBeVisible({ timeout: 10_000 });
    await expect(fire.getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);
    await expect(
      owner.getByRole('listitem').filter({ hasText: 'Fire Alpha' }).getByText('Left', { exact: true }),
    ).toBeVisible({ timeout: 10_000 });
  } finally {
    await ownerCtx.close();
    await fireCtx.close();
    await medCtx.close();
  }
});
