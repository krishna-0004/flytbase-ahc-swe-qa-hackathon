import * as incidents from './incidents/index.js';
import * as map from './map/index.js';
import * as drones from './drones/index.js';
import * as communication from './communication/index.js';
import * as tasks from './tasks/index.js';
import * as history from './history/index.js';

export const MODULES = [incidents, map, drones, communication, tasks, history];

/**
 * Registers all backend domain modules with the injected dependencies.
 * @param {object} deps Shared backend dependencies (app, io, publish, sim, video, retained, faults, clock, etc.).
 * @returns {number} Number of registered modules.
 */
export function registerModules(deps) {
  for (const mod of MODULES) {
    mod.register(deps);
  }
  return MODULES.length;
}
