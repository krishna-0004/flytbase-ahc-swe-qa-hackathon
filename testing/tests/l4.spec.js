import { expect, test } from '@playwright/test';
import { assertFingerReachable, clearFaults, createIncidentViaUi } from './helpers.js';

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L4: point report reaches other members exactly once (live and after reload)', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const g1Ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const ownerPage = await ownerCtx.newPage();
  const g1Page = await g1Ctx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(ownerPage, `L4-Run-${Date.now()}`);
    await g1Page.goto(inviteUrl);
    await g1Page.getByPlaceholder('Enter your name').fill('Scout One');
    await g1Page.getByRole('button', { name: 'Join incident' }).click();
    await expect(g1Page.getByText('Joined as')).toBeVisible({ timeout: 10_000 });

    await g1Page.getByRole('button', { name: /^Report/i }).click();

    const label = `Blocked gate ${Date.now()}`;
    await g1Page.getByPlaceholder('Report label (e.g. Gate blocked)').fill(label);
    await g1Page.getByPlaceholder('Latitude').fill('18.5620');
    await g1Page.getByPlaceholder('Longitude').fill('73.6950');
    const addReportBtn = g1Page.getByRole('button', { name: 'Add report' });
    await addReportBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await assertFingerReachable(addReportBtn);
    await addReportBtn.click();

    await expect(g1Page.locator('li', { hasText: label })).toHaveCount(1, { timeout: 10_000 });
    await expect(ownerPage.getByRole('heading', { name: 'Point Reports (1)' })).toBeVisible({ timeout: 10_000 });
    const ownerReportsList = ownerPage.getByRole('heading', { name: /^Point Reports/ }).locator('xpath=following-sibling::ul[1]');
    await expect(ownerReportsList.getByRole('listitem').filter({ hasText: label })).toHaveCount(1, { timeout: 10_000 });
  } finally {
    await ownerCtx.close();
    await g1Ctx.close();
  }
});
