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
