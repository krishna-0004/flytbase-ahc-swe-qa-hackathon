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

const coordSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

const createShapeSchema = z.object({
  kind: z.enum(['line', 'area', 'boundary']),
  label: z.string().trim().min(1).max(120),
  coordinates: z.array(coordSchema).min(2).max(200),
});

const updateShapeSchema = z.object({
  expectedVersion: z.number().int().min(1),
  label: z.string().trim().min(1).max(120).optional(),
  coordinates: z.array(coordSchema).min(2).max(200).optional(),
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

  r.get('/incidents/:id/shapes', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const shapes = await service.listShapes(req.params.id);
    res.json({ shapes });
  });

  r.post('/incidents/:id/shapes', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const parsed = createShapeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const shape = await service.createShape({
        incidentId: req.params.id,
        participant: auth.participant,
        ...parsed.data,
      });
      return res.status(201).json({ shape });
    } catch (err) {
      if (err instanceof MapError) return res.status(err.status).json({ error: err.message });
      console.error('[map]', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  r.put('/incidents/:id/shapes/:shapeId', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const parsed = updateShapeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    }
    try {
      const shape = await service.updateShape({
        incidentId: req.params.id,
        shapeId: req.params.shapeId,
        participant: auth.participant,
        ...parsed.data,
      });
      return res.json({ shape });
    } catch (err) {
      if (err instanceof MapError) return res.status(err.status).json({ error: err.message });
      console.error('[map]', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  r.get('/incidents/:id/shapes/:shapeId/versions/:version', async (req, res) => {
    const auth = await requireMember(req, res);
    if (!auth) return;
    const ver = Number(req.params.version);
    if (!Number.isInteger(ver) || ver < 1) {
      return res.status(400).json({ error: 'version must be a positive integer' });
    }
    try {
      const snapshot = await service.getShapeVersion(req.params.id, req.params.shapeId, ver);
      return res.json({ shape: snapshot });
    } catch (err) {
      if (err instanceof MapError) return res.status(err.status).json({ error: err.message });
      console.error('[map]', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  return r;
}
