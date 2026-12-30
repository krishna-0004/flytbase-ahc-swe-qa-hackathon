import { createIncidentRepository } from './repository.js';
import { createIncidentService } from './service.js';
import { createIncidentRouter } from './router.js';
import { attachIncidentSocket } from './socket.js';

/**
 * Incident and access management module (roles, incident lifecycle, and permitted roster).
 * @param {object} deps Injected backend dependencies.
 */
export function register(deps) {
  if (!deps?.db || !deps?.withTransaction || !deps?.eventWriter || !deps?.app || !deps?.io) {
    return;
  }

  const repo = createIncidentRepository(deps.db);
  let service;
  const incidentSocket = attachIncidentSocket(deps.io, () => service);

  service = createIncidentService({
    repo,
    withTransaction: deps.withTransaction,
    eventWriter: deps.eventWriter,
    clock: deps.clock ?? (() => Date.now()),
    onRosterChange: (incidentId, participants) => incidentSocket.emitRoster(incidentId, participants),
    onIncidentClosed: (incidentId) => incidentSocket.disconnectIncident(incidentId),
  });

  deps.app.use('/api', createIncidentRouter(service, { operatorKey: deps.operatorKey ?? 'operator-secret' }));
}
