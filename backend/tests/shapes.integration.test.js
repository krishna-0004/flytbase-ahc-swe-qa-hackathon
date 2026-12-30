import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://cockpit:cockpit@localhost:5432/cockpit';
const OPERATOR_KEY = 'shapes-operator-key';

describe('M2 versioned shapes, boundary lock, history, and message references', () => {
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

  it('enforces optimistic version locking, keeps old versions, preserves message references, and blocks closed writes', async () => {
    const inc = await request(appCtx.app)
      .post('/api/incidents')
      .set('x-operator-key', OPERATOR_KEY)
      .send({ name: 'Shapes Drill', ownerName: 'Cmdr' });
    const { incident, ownerSessionToken, inviteToken } = inc.body;

    const guestJoin = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Field 1', requestId: randomUUID() });
    const guestToken = guestJoin.body.sessionToken;

    // Guest cannot set incident boundary
    const guestBoundary = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/shapes`)
      .set('authorization', `Bearer ${guestToken}`)
      .send({
        kind: 'boundary',
        label: 'Zone',
        coordinates: [{ lat: 18.56, lng: 73.69 }, { lat: 18.57, lng: 73.69 }, { lat: 18.57, lng: 73.70 }],
      });
    expect(guestBoundary.status).toBe(403);

    // Owner creates boundary v1
    const v1Coords = [{ lat: 18.56, lng: 73.69 }, { lat: 18.57, lng: 73.69 }, { lat: 18.57, lng: 73.70 }];
    const createRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/shapes`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ kind: 'boundary', label: 'Perimeter', coordinates: v1Coords });
    expect(createRes.status).toBe(201);
    const shapeId = createRes.body.shape.id;
    expect(createRes.body.shape.version).toBe(1);

    // Message references shape v1
    const msgRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ body: 'Hold inside v1', contextType: 'shape', contextId: shapeId, contextVersion: 1 });
    expect(msgRes.status).toBe(201);
    expect(msgRes.body.instruction.contextId).toBe(shapeId);
    expect(msgRes.body.instruction.contextVersion).toBe(1);

    // Owner updates boundary to v2 with expectedVersion: 1
    const v2Coords = [{ lat: 18.55, lng: 73.68 }, { lat: 18.58, lng: 73.68 }, { lat: 18.58, lng: 73.71 }];
    const updateRes = await request(appCtx.app)
      .put(`/api/incidents/${incident.id}/shapes/${shapeId}`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ expectedVersion: 1, coordinates: v2Coords });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.shape.version).toBe(2);

    // Stale edit (expectedVersion: 1) MUST fail with 409 Conflict
    const staleRes = await request(appCtx.app)
      .put(`/api/incidents/${incident.id}/shapes/${shapeId}`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ expectedVersion: 1, label: 'Stale Overwrite' });
    expect(staleRes.status).toBe(409);

    // Historical v1 is still intact and matches original coordinates
    const oldVer = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/shapes/${shapeId}/versions/1`)
      .set('authorization', `Bearer ${guestToken}`);
    expect(oldVer.status).toBe(200);
    expect(oldVer.body.shape.version).toBe(1);
    expect(oldVer.body.shape.coordinates).toEqual(v1Coords);

    // Recovery restores current v2 shape once
    const rec = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/recovery`)
      .set('authorization', `Bearer ${guestToken}`);
    expect(rec.body.shapes).toHaveLength(1);
    expect(rec.body.shapes[0].version).toBe(2);

    // Closed incident rejects shape writes
    await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/close`)
      .set('authorization', `Bearer ${ownerSessionToken}`);
    const closedWrite = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/shapes`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ kind: 'line', label: 'Late', coordinates: [{ lat: 18.56, lng: 73.69 }, { lat: 18.57, lng: 73.70 }] });
    expect(closedWrite.status).toBe(401);
  });
});
