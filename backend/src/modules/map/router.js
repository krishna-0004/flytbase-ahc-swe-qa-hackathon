import { Router } from 'express';
import { z } from 'zod';
import { MapError } from './service.js';

const createReportSchema = z.object({
  label: z.string().trim().min(1).max(120),
  status: z.enum(['open', 'hazard', 'clear']).default('open'),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  requestId: z.string().trim().min(1).max(120).optional(),
});

const shareLocationSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  source: z.enum(['gps', 'typed']).default('gps'),
  capturedAt: z.string().datetime().optional(),
});

/**
 * Express router for M2 incident point reports.
 * @param {ReturnType<import('./service.js').createMapService>} service
 * @param {object} incidentRuntime
 */
export function createMapRouter(service, incidentRuntime) {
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

  r.get('/incidents/:id/reports', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const reports = await service.listReports(req.params.id);
    res.json({ reports });
  });

  r.post('/incidents/:id/reports', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const parsed = createReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const report = await service.addReport({
        incidentId: req.params.id,
        participant: auth.participant,
        ...parsed.data,
      });
      return res.status(201).json({ report });
    } catch (err) {
      if (err instanceof MapError) return res.status(err.status).json({ error: err.message });
      console.error('[map]', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  r.get('/incidents/:id/locations', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const locations = await service.listLatestLocations(req.params.id);
    res.json({ locations });
  });

  r.post('/incidents/:id/location', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const parsed = shareLocationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const location = await service.shareLocation({
        incidentId: req.params.id,
        participant: auth.participant,
        ...parsed.data,
      });
      return res.status(201).json({ location });
    } catch (err) {
      if (err instanceof MapError) return res.status(err.status).json({ error: err.message });
      console.error('[map]', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  return r;
}
