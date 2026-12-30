/**
 * Per-invite browser persistence for guest incident sessions.
 * Stored values are always re-validated server-side before use.
 */

export function guestSessionKey(inviteToken) {
  return `incident:guest:${inviteToken}`;
}

export function saveGuestSession(inviteToken, session, storage = globalThis.localStorage) {
  if (!inviteToken || !session?.sessionToken || !session?.incident?.id || !storage) return;
  try {
    storage.setItem(guestSessionKey(inviteToken), JSON.stringify(session));
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

export function loadGuestSession(inviteToken, storage = globalThis.localStorage) {
  if (!inviteToken || !storage) return null;
  try {
    const raw = storage.getItem(guestSessionKey(inviteToken));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.sessionToken || !parsed?.incident?.id || !parsed?.participant?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearGuestSession(inviteToken, storage = globalThis.localStorage) {
  if (!inviteToken || !storage) return;
  try {
    storage.removeItem(guestSessionKey(inviteToken));
  } catch {
    // Ignore storage errors.
  }
}
