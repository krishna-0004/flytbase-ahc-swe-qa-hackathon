import { Router } from 'express';
import { z } from 'zod';
import { CommunicationError } from './service.js';

const sendInstructionSchema = z.object({
  body: z.string().trim().min(1).max(500),
  priority: z.enum(['normal', 'emergency']).default('emergency'),
  audienceType: z.enum(['all', 'team', 'person']).default('all'),
  audienceTargetId: z.string().trim().min(1).max(120).optional().nullable(),
  contextType: z.enum(['shape', 'report']).optional().nullable(),
  contextId: z.string().trim().min(1).max(120).optional().nullable(),
  contextVersion: z.number().int().min(1).optional().nullable(),
  requestId: z.string().trim().min(1).max(120).optional(),
});

/**
 * Express router for M4 emergency instructions and acknowledgements.
 * @param {ReturnType<import('./service.js').createCommunicationService>} service
 * @param {object} incidentRuntime
 */
export function createCommunicationRouter(service, incidentRuntime) {
  const r = Router();

  async function requireMember(req, res) {
    const auth = await incidentRuntime.authenticateSession(incidentRuntime.readSessionToken(req));
    if (!auth) {
      res.status(401).json({ error: 'invalid or closed session' });
      return null;
    }
    if (auth.participant.incidentId !== req.params.id) {
      res.status(403).json({ error: 'forbidden' });
      return null;
    }
    return auth;
  }

  r.get('/incidents/:id/instructions', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const instructions = await service.listInstructionsForParticipant(req.params.id, auth.participant);
    res.json({ instructions });
  });

  r.post('/incidents/:id/instructions', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const parsed = sendInstructionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const instruction = await service.sendInstruction({
        incidentId: req.params.id,
        participant: auth.participant,
        ...parsed.data,
      });
      return res.status(201).json({ instruction });
    } catch (err) {
      if (err instanceof CommunicationError) return res.status(err.status).json({ error: err.message });
      console.error('[communication]', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  r.post('/incidents/:id/instructions/:messageId/ack', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    try {
      const result = await service.acknowledge({
        incidentId: req.params.id,
        participant: auth.participant,
        messageId: req.params.messageId,
      });
      return res.status(200).json(result);
    } catch (err) {
      if (err instanceof CommunicationError) return res.status(err.status).json({ error: err.message });
      console.error('[communication]', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  return r;
}
