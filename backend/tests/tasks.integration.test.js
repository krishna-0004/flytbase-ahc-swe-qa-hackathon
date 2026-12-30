import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDb, schema } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://cockpit:cockpit@localhost:5432/cockpit';
const OPERATOR_KEY = 'tasks-operator-key';

describe('M5 drone inspection requests (real PostgreSQL)', () => {
  let dbHandle;
  let appCtx;

  beforeAll(async () => {
    dbHandle = createDb(DATABASE_URL);
    await runMigrations(dbHandle.db);
    appCtx = createApp({
      db: dbHandle.db,
      operatorKey: OPERATOR_KEY,
      simSharedSecret: 'sim-secret',
      simUrl: 'http://127.0.0.1:1',
      corsOrigin: ['*'],
      orgId: 'flytbase',
      videoApiUrl: 'http://127.0.0.1:1',
      videoRtspInternal: 'rtsp://localhost:8554',
      videoWhepPublicUrl: 'http://localhost:8889',
      videoSampleFiles: ['/samples/sample-1.mp4'],
    });
  });

  afterAll(async () => {
    appCtx?.io?.close();
    await dbHandle?.close();
  });

  it('allows guest to create drone request, restricts status updates to owner, logs events, and blocks closed writes', async () => {
    const inc = await request(appCtx.app)
      .post('/api/incidents')
      .set('x-operator-key', OPERATOR_KEY)
      .send({ name: 'Drone Request Drill', ownerName: 'Cmdr' });
    const { incident, ownerSessionToken, inviteToken } = inc.body;

    const guestJoin = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Scout', requestId: randomUUID() });
    const guestToken = guestJoin.body.sessionToken;

    const createRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/drone-requests`)
      .set('authorization', `Bearer ${guestToken}`)
      .send({ latitude: 18.562, longitude: 73.695, note: 'Check roof' });
    expect(createRes.status).toBe(201);
    const reqId = createRes.body.request.id;
    expect(createRes.body.request.status).toBe('pending');

    // Guest cannot update status
    const guestUpdate = await request(appCtx.app)
      .put(`/api/incidents/${incident.id}/drone-requests/${reqId}`)
      .set('authorization', `Bearer ${guestToken}`)
      .send({ status: 'watching', assignedDroneId: 'drone-1' });
    expect(guestUpdate.status).toBe(403);

    // Owner updates to watching with drone-1
    const ownerUpdate = await request(appCtx.app)
      .put(`/api/incidents/${incident.id}/drone-requests/${reqId}`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ status: 'watching', assignedDroneId: 'drone-1' });
    expect(ownerUpdate.status).toBe(200);
    expect(ownerUpdate.body.request.status).toBe('watching');
    expect(ownerUpdate.body.request.assignedDroneId).toBe('drone-1');

    // Recovery includes droneRequests
    const rec = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/recovery`)
      .set('authorization', `Bearer ${guestToken}`);
    expect(rec.body.droneRequests).toHaveLength(1);
    expect(rec.body.droneRequests[0].status).toBe('watching');

    // Events recorded
    const events = await dbHandle.db
      .select()
      .from(schema.incidentEvents)
      .where(eq(schema.incidentEvents.incidentId, incident.id));
    const types = events.map((e) => e.eventType);
    expect(types).toContain('tasks.drone_request_created');
    expect(types).toContain('tasks.drone_request_updated');

    // Closed incident blocks new requests
    await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/close`)
      .set('authorization', `Bearer ${ownerSessionToken}`);
    const closedCreate = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/drone-requests`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ latitude: 18.56, longitude: 73.69, note: 'Too late' });
    expect(closedCreate.status).toBe(401);
  });
});
