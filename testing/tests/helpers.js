const API_URL = process.env.API_URL ?? 'http://localhost:4000';

export async function ensureVideoStarted(deviceId = 'drone-1') {
  const res = await fetch(`${API_URL}/api/control/video`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'start', deviceId }),
  });
  if (!res.ok) throw new Error(`ensureVideoStarted failed: ${res.status}`);
  return res.json();
}

export async function clearFaults() {
  const res = await fetch(`${API_URL}/api/control/fault`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`clearFaults failed: ${res.status}`);
}

export async function injectFault(body) {
  const res = await fetch(`${API_URL}/api/control/fault`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`injectFault failed: ${res.status}`);
  return res.json();
}

/**
 * Drives the operator page as a real user to create an isolated incident and extract its invite URL.
 * @param {import('@playwright/test').Page} page
 * @param {string} incidentName
 */
export async function createIncidentViaUi(page, incidentName) {
  await page.goto('/operator');
  await page.getByPlaceholder('e.g. Warehouse Search').fill(incidentName);
  await page.getByRole('button', { name: 'Create incident' }).click();
  const inviteInput = page.locator('input[readonly]');
  await inviteInput.waitFor({ state: 'visible', timeout: 10_000 });
  const inviteUrl = await inviteInput.inputValue();
  if (!inviteUrl.includes('/join/')) {
    throw new Error(`Unexpected invite URL: ${inviteUrl}`);
  }
  return inviteUrl;
}

/**
 * Verifies a finger can actually tap a control at the current viewport:
 * - inside viewport bounds
 * - not clipped by any overflow-hidden/clip ancestor
 * - centre point is hit-testable via document.elementFromPoint
 * @param {import('@playwright/test').Locator} locator
 */
export async function assertFingerReachable(locator) {
  await locator.waitFor({ state: 'attached', timeout: 10_000 });
  const result = await locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { ok: false, reason: `zero size (${rect.width}x${rect.height})` };
    }
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (cx < 0 || cx > window.innerWidth || cy < 0 || cy > window.innerHeight) {
      return { ok: false, reason: `centre (${cx.toFixed(1)}, ${cy.toFixed(1)}) outside viewport (${window.innerWidth}x${window.innerHeight})` };
    }
    let parent = el.parentElement;
    while (parent) {
      const style = window.getComputedStyle(parent);
      const clips =
        style.overflowY === 'hidden' ||
        style.overflowY === 'clip' ||
        style.overflowX === 'hidden' ||
        style.overflowX === 'clip';
      if (clips) {
        const pr = parent.getBoundingClientRect();
        if (cy < pr.top || cy > pr.bottom || cx < pr.left || cx > pr.right) {
          return { ok: false, reason: `centre (${cx.toFixed(1)}, ${cy.toFixed(1)}) clipped by ancestor rect (${pr.left.toFixed(1)}..${pr.right.toFixed(1)}, ${pr.top.toFixed(1)}..${pr.bottom.toFixed(1)})` };
        }
      }
      parent = parent.parentElement;
    }
    const hit = document.elementFromPoint(cx, cy);
    if (!hit || (hit !== el && !el.contains(hit))) {
      return { ok: false, reason: `elementFromPoint returned ${hit ? hit.tagName : 'null'} instead of target` };
    }
    return { ok: true, cx, cy };
  });
  if (!result.ok) {
    throw new Error(`Control is not finger-reachable: ${result.reason}`);
  }
}
