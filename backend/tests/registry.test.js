import { describe, expect, it, vi } from 'vitest';
import { MODULES, registerModules } from '../src/modules/registry.js';

describe('module registry', () => {
  it('registers all six backend modules with injected deps once', () => {
    expect(MODULES).toHaveLength(6);
    const spies = MODULES.map((m) => vi.spyOn(m, 'register'));
    const deps = { app: {}, publish: vi.fn() };

    const count = registerModules(deps);

    expect(count).toBe(6);
    for (const spy of spies) {
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(deps);
      spy.mockRestore();
    }
  });
});
