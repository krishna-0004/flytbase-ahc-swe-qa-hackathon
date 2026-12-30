import { describe, expect, it } from 'vitest';
import {
  clearGuestSession,
  guestSessionKey,
  loadGuestSession,
  saveGuestSession,
} from './sessionStorage.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('guest sessionStorage helper', () => {
  it('saves, loads, and clears per invite token', () => {
    const storage = createMemoryStorage();
    const s = { sessionToken: 'tok-1', incident: { id: 'inc-1' }, participant: { id: 'p-1', displayName: 'Ada' } };
    saveGuestSession('inv-a', s, storage);
    expect(loadGuestSession('inv-a', storage)).toEqual(s);
    expect(loadGuestSession('inv-b', storage)).toBeNull();
    clearGuestSession('inv-a', storage);
    expect(storage.getItem(guestSessionKey('inv-a'))).toBeNull();
  });

  it('returns null for corrupt or incomplete data', () => {
    const storage = createMemoryStorage();
    storage.setItem(guestSessionKey('inv-bad'), '{not-json');
    expect(loadGuestSession('inv-bad', storage)).toBeNull();
    storage.setItem(guestSessionKey('inv-partial'), JSON.stringify({ sessionToken: 'only-token' }));
    expect(loadGuestSession('inv-partial', storage)).toBeNull();
  });
});
