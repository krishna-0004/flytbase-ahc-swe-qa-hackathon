import { Router } from 'express';
import { z } from 'zod';
import { IncidentError } from './service.js';

const createIncidentSchema = z.object({
  name: z.string().trim().min(1).max(120),
  ownerName: z.string().trim().min(1).max(80).optional(),
});

const joinSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  requestId: z.string().trim().min(1).max(120),
  team: z.enum(['Fire', 'Medical', 'Police', 'Utility']).optional(),
});

function readSessionToken(req) {
  const auth = req.get('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return req.get('x-session-token')?.trim() ?? '';
}

function handleError(res, err) {
  if (err instanceof IncidentError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error('[incidents]', err);
  return res.status(500).json({ error: 'internal error' });
}

/**
 * Express router for M1 incident and invitation endpoints.
 * @param {ReturnType<import('./service.js').createIncidentService>} service
 * @param {{ operatorKey: string }} opts
 */
export function createIncidentRouter(service, { operatorKey }) {
  const r = Router();

  r.post('/incidents', async (req, res) => {
    const key = req.get('x-operator-key');
    if (!key || key !== operatorKey) {
      return res.status(403).json({ error: 'operator access required' });
    }
    const parsed = createIncidentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const result = await service.createIncident(parsed.data);
      return res.status(201).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  r.get('/incidents/:id/roster', async (req, res) => {
    try {
      const result = await service.getRoster(req.params.id, readSessionToken(req));
      return res.json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  r.post('/incidents/:id/close', async (req, res) => {
    try {
      const result = await service.closeIncident(req.params.id, readSessionToken(req));
      return res.json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  r.post('/incidents/:id/leave', async (req, res) => {
    try {
      const result = await service.leaveIncident(req.params.id, readSessionToken(req));
      return res.json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  r.get('/invitations/:token', async (req, res) => {
    try {
      const result = await service.inspectInvitation(req.params.token);
      return res.json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  r.post('/invitations/:token/join', async (req, res) => {
    const parsed = joinSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const result = await service.joinIncident({
        inviteToken: req.params.token,
        displayName: parsed.data.displayName,
        requestId: parsed.data.requestId,
        team: parsed.data.team,
      });
      return res.status(result.alreadyJoined ? 200 : 201).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  return r;
}
