import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { createTasksRepository } from './repository.js';

const createReqSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  note: z.string().trim().max(300).default(''),
});

const updateReqSchema = z.object({
  status: z.enum(['seen', 'watching', 'done']),
  assignedDroneId: z.string().trim().min(1).max(60).optional().nullable(),
});

/**
 * Task and decision management module (drone inspection requests & status lifecycle).
 * @param {object} deps Injected backend dependencies.
 */
export function register(deps) {
  if (!deps?.db || !deps?.withTransaction || !deps?.eventWriter || !deps?.app || !deps?.incidentRuntime?.authenticateSession) {
    return;
  }

  const repo = createTasksRepository(deps.db);
  const clock = deps.clock ?? (() => Date.now());
  deps.incidentRuntime.listDroneRequests = (incidentId) => repo.listDroneRequests(incidentId);

  const r = Router();

  async function requireMember(req, res) {
    const auth = await deps.incidentRuntime.authenticateSession(deps.incidentRuntime.readSessionToken(req));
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

  r.get('/incidents/:id/drone-requests', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const requests = await repo.listDroneRequests(req.params.id);
    return res.json({ requests });
  });

  r.post('/incidents/:id/drone-requests', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const parsed = createReqSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const now = new Date(clock());
      const reqId = `dreq-${randomUUID()}`;
      const row = await deps.withTransaction(async (tx) => {
        const inc = await repo.lockIncidentForUpdate(tx, req.params.id);
        if (!inc) throw Object.assign(new Error('incident not found'), { status: 404 });
        if (inc.status !== 'active') throw Object.assign(new Error('incident is closed'), { status: 410 });

        const inserted = await repo.insertDroneRequest(tx, {
          id: reqId,
          incidentId: req.params.id,
          requesterParticipantId: auth.participant.id,
          latitude: parsed.data.latitude,
          longitude: parsed.data.longitude,
          note: parsed.data.note,
          status: 'pending',
          assignedDroneId: null,
          createdAt: now,
          updatedAt: now,
        });

        await deps.eventWriter.append(tx, {
          incidentId: req.params.id,
          actorId: auth.participant.id,
          actorSource: 'participant',
          eventType: 'tasks.drone_request_created',
          objectType: 'drone_request',
          objectId: reqId,
          payload: { latitude: parsed.data.latitude, longitude: parsed.data.longitude, note: parsed.data.note },
          occurredAt: now,
        });

        return { ...inserted, requesterName: auth.participant.displayName };
      });

      deps.incidentRuntime.emitToIncident?.(req.params.id, 'incident:drone_request', row);
      return res.status(201).json({ request: row });
    } catch (err) {
      return res.status(err.status ?? 500).json({ error: err.message });
    }
  });

  r.put('/incidents/:id/drone-requests/:requestId', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    if (auth.participant.assignedRole !== 'owner') {
      return res.status(403).json({ error: 'only the incident owner can update drone requests' });
    }
    const parsed = updateReqSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const now = new Date(clock());
      const row = await deps.withTransaction(async (tx) => {
        const inc = await repo.lockIncidentForUpdate(tx, req.params.id);
        if (!inc) throw Object.assign(new Error('incident not found'), { status: 404 });
        if (inc.status !== 'active') throw Object.assign(new Error('incident is closed'), { status: 410 });

        const updated = await repo.updateDroneRequest(tx, req.params.id, req.params.requestId, {
          status: parsed.data.status,
          assignedDroneId: parsed.data.assignedDroneId ?? null,
          updatedAt: now,
        });
        if (!updated) throw Object.assign(new Error('request not found'), { status: 404 });

        await deps.eventWriter.append(tx, {
          incidentId: req.params.id,
          actorId: auth.participant.id,
          actorSource: 'participant',
          eventType: 'tasks.drone_request_updated',
          objectType: 'drone_request',
          objectId: req.params.requestId,
          payload: { status: parsed.data.status, assignedDroneId: parsed.data.assignedDroneId ?? null },
          occurredAt: now,
        });

        return updated;
      });

      deps.incidentRuntime.emitToIncident?.(req.params.id, 'incident:drone_request', row);
      return res.json({ request: row });
    } catch (err) {
      return res.status(err.status ?? 500).json({ error: err.message });
    }
  });

  deps.app.use('/api', r);
}
