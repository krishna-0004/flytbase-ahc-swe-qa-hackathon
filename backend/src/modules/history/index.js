import { Router } from 'express';
import { createHistoryRepository } from './repository.js';

/**
 * History, recovery, and review module (audit timeline, replay, and post-incident review).
 * @param {object} deps Injected backend dependencies.
 */
export function register(deps) {
  if (!deps?.db || !deps?.app || !deps?.incidentRuntime?.authenticateSession) {
    return;
  }

  const repo = createHistoryRepository(deps.db);
  const r = Router();

  r.get('/incidents/:id/recovery', async (req, res) => {
    const auth = await deps.incidentRuntime.authenticateSession(deps.incidentRuntime.readSessionToken(req));
    if (!auth) return res.status(401).json({ error: 'invalid or closed session' });
    if (auth.participant.incidentId !== req.params.id) {
      return res.status(403).json({ error: 'forbidden' });
    }

    const [participants, reports, locations, instructions, timeline] = await Promise.all([
      deps.incidentRuntime.listParticipants(req.params.id),
      deps.incidentRuntime.listReports ? deps.incidentRuntime.listReports(req.params.id) : [],
      deps.incidentRuntime.listLatestLocations ? deps.incidentRuntime.listLatestLocations(req.params.id) : [],
      deps.incidentRuntime.listInstructionsForParticipant
        ? deps.incidentRuntime.listInstructionsForParticipant(req.params.id, auth.participant)
        : [],
      repo.listRecentEvents(req.params.id, 30),
    ]);

    // Switchable defect (BUG=C): omit outstanding instructions from guest recovery snapshot.
    const hideInstructionsForGuest = process.env.BUG === 'C' && auth.participant.assignedRole === 'guest';

    return res.json({
      incident: auth.incident,
      participants,
      reports,
      locations,
      instructions: hideInstructionsForGuest ? [] : instructions,
      timeline,
    });
  });

  deps.app.use('/api', r);
}
