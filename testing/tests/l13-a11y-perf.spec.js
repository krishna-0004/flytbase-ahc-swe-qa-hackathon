import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { clearFaults, createIncidentViaUi } from './helpers.js';

// Stated performance thresholds BEFORE measurement:
const JOIN_THRESHOLD_MS = 5_000;
const UPDATE_DELAY_THRESHOLD_MS = 5_000;

test.afterEach(async () => {
  await clearFaults().catch(() => undefined);
});

test('L13: axe-core scan, keyboard Acknowledge, and join/update latency thresholds', async ({ browser }) => {
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const owner = await ownerCtx.newPage();
  const guest = await guestCtx.newPage();

  try {
    const inviteUrl = await createIncidentViaUi(owner, `L13-A11y-${Date.now()}`);
    await guest.goto(inviteUrl);

    // Measure join time (from clicking Join incident to seeing Joined as)
    await guest.getByPlaceholder('Enter your name').fill('Keyboard Responder');
    const joinStart = Date.now();
    await guest.getByRole('button', { name: 'Join incident' }).click();
    await expect(guest.getByText('Joined as')).toBeVisible({ timeout: JOIN_THRESHOLD_MS });
    const joinMs = Date.now() - joinStart;
    test.info().annotations.push({ type: 'metric', description: `join_ms=${joinMs} (threshold=${JOIN_THRESHOLD_MS})` });
    expect(joinMs).toBeLessThanOrEqual(JOIN_THRESHOLD_MS);

    // Measure instruction delivery latency
    const instructionText = `Key ack test ${Date.now()}`;
    await owner.getByPlaceholder('e.g. Clear north gate immediately').fill(instructionText);
    const sendStart = Date.now();
    await owner.getByRole('button', { name: 'Send to everyone' }).click();

    const ackBtn = guest.getByRole('button', { name: 'Acknowledge' });
    await expect(ackBtn).toBeVisible({ timeout: UPDATE_DELAY_THRESHOLD_MS });
    const updateMs = Date.now() - sendStart;
    test.info().annotations.push({
      type: 'metric',
      description: `update_delay_ms=${updateMs} (threshold=${UPDATE_DELAY_THRESHOLD_MS})`,
    });
    expect(updateMs).toBeLessThanOrEqual(UPDATE_DELAY_THRESHOLD_MS);

    // Keyboard-only Acknowledge: focus and press Enter
    await ackBtn.focus();
    await guest.keyboard.press('Enter');
    await expect(ackBtn).toBeHidden({ timeout: 10_000 });
    await expect(
      owner.getByRole('listitem').filter({ hasText: 'Keyboard Responder' }).getByText('acknowledged', { exact: true }),
    ).toBeVisible({ timeout: 10_000 });

    // axe-core accessibility check (fail on critical or serious violations)
    const ownerAxe = await new AxeBuilder({ page: owner }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const guestAxe = await new AxeBuilder({ page: guest }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const ownerSerious = ownerAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    const guestSerious = guestAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');

    test.info().annotations.push({
      type: 'axe',
      description: `owner_serious=${ownerSerious.map((v) => `${v.id}(${v.impact})`).join(',') || 'none'} | guest_serious=${guestSerious.map((v) => `${v.id}(${v.impact})`).join(',') || 'none'}`,
    });

    expect(ownerSerious, `owner axe violations: ${JSON.stringify(ownerSerious.map((v) => v.id))}`).toEqual([]);
    expect(guestSerious, `guest axe violations: ${JSON.stringify(guestSerious.map((v) => v.id))}`).toEqual([]);
  } finally {
    await ownerCtx.close();
    await guestCtx.close();
  }
});
