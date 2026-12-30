import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { topic } from '@cockpit/protocol';
import { createHistoryRepository } from './repository.js';

const TELEMETRY_SAMPLE_MS = 5000;

/**
 * History, recovery, and review module (audit timeline, replay, and post-incident review).
 * Records guest connect/disconnect/reconnect events and samples drone position + battery every 5s.
 * @param {object} deps Injected backend dependencies.
 */
export function register(deps) {
  if (!deps?.db || !deps?.app || !deps?.incidentRuntime?.authenticateSession) {
    return;
  }

  const repo = createHistoryRepository(deps.db);
  const operatorKey = deps.operatorKey ?? 'operator-secret';
  const orgId = deps.orgId ?? 'flytbase';
  const clock = deps.clock ?? (() => Date.now());

  const recordConnectionEvent = async (incidentId, participantId, eventType) => {
    if (!deps.withTransaction || !deps.eventWriter) return;
    try {
      await deps.withTransaction(async (tx) => {
        const inc = await repo.findIncidentById(tx, incidentId);
        if (!inc || inc.status !== 'active') return;
        await deps.eventWriter.append(tx, {
          incidentId,
          actorId: participantId,
          actorSource: 'participant',
          eventType,
          objectType: 'participant',
          objectId: participantId,
          payload: {},
          occurredAt: new Date(clock()),
        });
      });
    } catch (err) {
      console.error('[history] connection event error', err);
    }
  };

  deps.incidentRuntime.onSocketConnect?.(async ({ incidentId, participantId, role, isReconnect }) => {
    if (role !== 'guest') return;
    await recordConnectionEvent(
      incidentId,
      participantId,
      isReconnect ? 'participant.reconnected' : 'participant.connected',
    );
  });

  deps.incidentRuntime.onSocketDisconnect?.(async ({ incidentId, participantId, role }) => {
    if (role !== 'guest') return;
    await recordConnectionEvent(incidentId, participantId, 'participant.disconnected');
  });

  // Sample drone position + battery every 5s while any incident is active.
  if (deps.sim && deps.retained) {
    const sampleTimer = setInterval(async () => {
      try {
        const active = await repo.listActiveIncidents();
        if (active.length === 0) return;
        const devices = await deps.sim.devices();
        const drones = devices.filter((d) => d.type === 'drone');
        if (drones.length === 0) return;
        const sampledAt = new Date(clock());
        const rows = [];
        for (const inc of active) {
          for (const d of drones) {
            for (const attr of ['global_position', 'battery']) {
              const payload = deps.retained.get(topic(orgId, d.id, attr));
              if (payload !== undefined) {
                rows.push({
                  id: `tel-${randomUUID()}`,
                  incidentId: inc.id,
                  deviceId: d.id,
                  attribute: attr,
                  payload,
                  sampledAt,
                });
              }
            }
          }
        }
        await repo.insertTelemetrySamples(rows);
      } catch {
        // Ignore transient sim/db polling errors while idle
      }
    }, TELEMETRY_SAMPLE_MS);
    sampleTimer.unref?.();
  }

  const r = Router();

  r.get('/incidents/:id/recovery', async (req, res) => {
    const auth = await deps.incidentRuntime.authenticateSession(deps.incidentRuntime.readSessionToken(req));
    if (!auth) return res.status(401).json({ error: 'invalid or closed session' });
    if (auth.participant.incidentId !== req.params.id) {
      return res.status(403).json({ error: 'forbidden' });
    }

    const [participants, reports, locations, shapes, droneRequests, instructions, timeline] = await Promise.all([
      deps.incidentRuntime.listParticipants(req.params.id),
      deps.incidentRuntime.listReports ? deps.incidentRuntime.listReports(req.params.id) : [],
      deps.incidentRuntime.listLatestLocations ? deps.incidentRuntime.listLatestLocations(req.params.id) : [],
      deps.incidentRuntime.listShapes ? deps.incidentRuntime.listShapes(req.params.id) : [],
      deps.incidentRuntime.listDroneRequests ? deps.incidentRuntime.listDroneRequests(req.params.id) : [],
      deps.incidentRuntime.listInstructionsForParticipant
        ? deps.incidentRuntime.listInstructionsForParticipant(req.params.id, auth.participant)
        : [],
      repo.listRecentEvents(req.params.id, 30),
    ]);

    const connectedIds = deps.incidentRuntime.getConnectedParticipantIds
      ? deps.incidentRuntime.getConnectedParticipantIds(req.params.id)
      : [];

    // Switchable defect (BUG=C): omit outstanding instructions from guest recovery snapshot.
    const hideInstructionsForGuest = process.env.BUG === 'C' && auth.participant.assignedRole === 'guest';

    return res.json({
      incident: auth.incident,
      participants,
      connectedIds,
      reports,
      locations,
      shapes,
      droneRequests,
      instructions: hideInstructionsForGuest ? [] : instructions,
      timeline,
    });
  });

  // Read-only post-incident review: operator key only; guests and invite links get no access.
  r.get('/incidents/:id/review', async (req, res) => {
    const key = req.get('x-operator-key');
    if (!key || key !== operatorKey) {
      return res.status(403).json({ error: 'operator access required' });
    }
    const bundle = await repo.loadReviewBundle(req.params.id);
    if (!bundle) return res.status(404).json({ error: 'incident not found' });
    return res.json(bundle);
  });

  deps.app.use('/api', r);
}
