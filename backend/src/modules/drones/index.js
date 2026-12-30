import { Router } from 'express';
import { parseTopic, topic } from '@cockpit/protocol';

const ALLOWED_ATTRIBUTES = new Set(['battery', 'global_position', 'video']);

/**
 * Drone and telemetry management module (fleet state, telemetry feeds, and media status).
 * Streams only battery, global_position, and video to authenticated `/incidents` sockets.
 * @param {object} deps Injected backend dependencies.
 */
export function register(deps) {
  if (!deps?.app || !deps?.io || !deps?.sim || !deps?.retained || !deps?.incidentRuntime?.authenticateSession) {
    return;
  }

  const orgId = deps.orgId ?? 'flytbase';
  const nsp = deps.io.of('/incidents');

  deps.incidentRuntime.onPublish = (msg) => {
    const parsed = parseTopic(msg.topic);
    if (!parsed || !ALLOWED_ATTRIBUTES.has(parsed.attribute)) return;
    let payload = msg.payload;
    // Switchable defect (BUG=B): drone-1 reports drone-2's position while keeping its own label.
    if (process.env.BUG === 'B' && parsed.deviceId === 'drone-1' && parsed.attribute === 'global_position') {
      const other = deps.retained.get(topic(orgId, 'drone-2', 'global_position'));
      if (other) payload = other;
    }
    nsp.emit('incident:telemetry', {
      deviceId: parsed.deviceId,
      attribute: parsed.attribute,
      payload,
      receivedAt: Date.now(),
    });
  };

  const r = Router();

  r.get('/incidents/:id/drones', async (req, res) => {
    const auth = await deps.incidentRuntime.authenticateSession(deps.incidentRuntime.readSessionToken(req));
    if (!auth) return res.status(401).json({ error: 'invalid or closed session' });
    if (auth.participant.incidentId !== req.params.id) {
      return res.status(403).json({ error: 'forbidden' });
    }

    try {
      const devices = await deps.sim.devices();
      const drones = devices
        .filter((d) => d.type === 'drone')
        .map((d) => ({
          id: d.id,
          name: d.name,
          battery: deps.retained.get(topic(orgId, d.id, 'battery')) ?? null,
          global_position: deps.retained.get(topic(orgId, d.id, 'global_position')) ?? null,
          video: deps.retained.get(topic(orgId, d.id, 'video')) ?? null,
        }));
      return res.json({ drones });
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
  });

  deps.app.use('/api', r);
}
