import { createCommunicationRepository } from './repository.js';
import { createCommunicationService } from './service.js';
import { createCommunicationRouter } from './router.js';

/**
 * Communication management module (messages, channels, and responder notifications).
 * @param {object} deps Injected backend dependencies.
 */
export function register(deps) {
  if (!deps?.db || !deps?.withTransaction || !deps?.eventWriter || !deps?.app || !deps?.incidentRuntime?.authenticateSession) {
    return;
  }

  const repo = createCommunicationRepository(deps.db);
  const service = createCommunicationService({
    repo,
    withTransaction: deps.withTransaction,
    eventWriter: deps.eventWriter,
    clock: deps.clock ?? (() => Date.now()),
    emitToIncident: deps.incidentRuntime.emitToIncident,
    emitToParticipant: deps.incidentRuntime.emitToParticipant,
    isParticipantConnected: deps.incidentRuntime.isParticipantConnected,
  });

  deps.incidentRuntime.onSocketConnect?.(async ({ incidentId, participantId, role }) => {
    if (role === 'guest') {
      await service.markDeliveredOnConnect(incidentId, participantId);
    }
  });

  deps.incidentRuntime.onParticipantJoinedInTx = (tx, ctx) =>
    service.enrollLateJoinerInTx(tx, ctx);

  deps.incidentRuntime.listInstructionsForParticipant = (incidentId, participant) =>
    service.listInstructionsForParticipant(incidentId, participant);

  deps.app.use('/api', createCommunicationRouter(service, deps.incidentRuntime));
}
