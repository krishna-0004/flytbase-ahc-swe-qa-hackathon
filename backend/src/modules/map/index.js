import { createMapRepository } from './repository.js';
import { createMapService } from './service.js';
import { createMapRouter } from './router.js';

/**
 * Shared map and situational awareness module (annotations, layers, and spatial context).
 * @param {object} deps Injected backend dependencies.
 */
export function register(deps) {
  if (!deps?.db || !deps?.withTransaction || !deps?.eventWriter || !deps?.app || !deps?.incidentRuntime?.authenticateSession) {
    return;
  }

  const repo = createMapRepository(deps.db);
  const service = createMapService({
    repo,
    withTransaction: deps.withTransaction,
    eventWriter: deps.eventWriter,
    clock: deps.clock ?? (() => Date.now()),
    emitToIncident: deps.incidentRuntime.emitToIncident,
  });

  deps.incidentRuntime.listReports = (incidentId) => service.listReports(incidentId);
  deps.incidentRuntime.listLatestLocations = (incidentId) => service.listLatestLocations(incidentId);
  deps.incidentRuntime.listShapes = (incidentId) => service.listShapes(incidentId);
  deps.app.use('/api', createMapRouter(service, deps.incidentRuntime));
}
