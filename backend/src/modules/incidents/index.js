import { createIncidentRepository } from './repository.js';
import { createIncidentService } from './service.js';
import { createIncidentRouter } from './router.js';
import { attachIncidentSocket } from './socket.js';

/**
 * Reads a session token from Authorization Bearer header or x-session-token.
 * @param {import('express').Request} req
 * @returns {string}
 */
export function readSessionToken(req) {
  const auth = req.get('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return req.get('x-session-token')?.trim() ?? '';
}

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
    onParticipantLeft: (incidentId, participantId) => incidentSocket.disconnectParticipant(incidentId, participantId),
    onParticipantJoinedInTx: async (tx, ctx) => {
      if (deps.incidentRuntime?.onParticipantJoinedInTx) {
        await deps.incidentRuntime.onParticipantJoinedInTx(tx, ctx);
      }
    },
  });

  if (deps.incidentRuntime) {
    Object.assign(deps.incidentRuntime, {
      authenticateSession: (token) => service.authenticateSession(token),
      readSessionToken,
      listParticipants: (incidentId) => repo.listParticipants(incidentId),
      emitToIncident: (incidentId, event, payload) => incidentSocket.emitToIncident(incidentId, event, payload),
      emitToParticipant: (participantId, event, payload) => incidentSocket.emitToParticipant(participantId, event, payload),
      isParticipantConnected: (incidentId, participantId) =>
        incidentSocket.isParticipantConnected(incidentId, participantId),
      getConnectedParticipantIds: (incidentId) => incidentSocket.getConnectedParticipantIds(incidentId),
      onSocketConnect: (listener) => incidentSocket.onConnect(listener),
      onSocketDisconnect: (listener) => incidentSocket.onDisconnect(listener),
    });
  }

  deps.app.use('/api', createIncidentRouter(service, { operatorKey: deps.operatorKey ?? 'operator-secret' }));
}
