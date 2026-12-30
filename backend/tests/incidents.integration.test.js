import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { io as createClient } from 'socket.io-client';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDb, schema } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://cockpit:cockpit@localhost:5432/cockpit';
const OPERATOR_KEY = 'test-operator-key';

function connectIncidentSocket(baseUrl, sessionToken) {
  return new Promise((resolve, reject) => {
    const socket = createClient(`${baseUrl}/incidents`, {
      auth: { sessionToken },
      transports: ['websocket'],
      reconnection: false,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => reject(err));
  });
}

describe('M1 incidents flow (real PostgreSQL + Socket.IO)', () => {
  let dbHandle;
  let appCtx;
  let baseUrl;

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
    await new Promise((resolve) => appCtx.httpServer.listen(0, '127.0.0.1', resolve));
    const addr = appCtx.httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    appCtx?.io?.close();
    await new Promise((resolve) => appCtx?.httpServer?.close(resolve));
    await dbHandle?.close();
  });

  it('rejects non-operator create and wrong invite token', async () => {
    const badCreate = await request(appCtx.app)
      .post('/api/incidents')
      .send({ name: 'Unauthorized' });
    expect(badCreate.status).toBe(403);

    const badInvite = await request(appCtx.app)
      .post('/api/invitations/does-not-exist/join')
      .send({ displayName: 'Alice', requestId: randomUUID() });
    expect(badInvite.status).toBe(404);
  });

  it('supports create -> double-click join dedup -> guest cannot close -> owner close disconnects guest', async () => {
    // 1. Operator creates incident
    const createRes = await request(appCtx.app)
      .post('/api/incidents')
      .set('x-operator-key', OPERATOR_KEY)
      .send({ name: 'Harbor Drill', ownerName: 'Cmdr' });
    expect(createRes.status).toBe(201);
    const { incident, ownerSessionToken, inviteToken } = createRes.body;

    // 2. Owner connects live roster socket
    const ownerSocket = await connectIncidentSocket(baseUrl, ownerSessionToken);
    const rosterUpdate = new Promise((resolve) => {
      ownerSocket.once('incident:roster', resolve);
    });

    // 3. Guest double-clicks Join concurrently with the same requestId
    const reqId = randomUUID();
    const [joinA, joinB] = await Promise.all([
      request(appCtx.app)
        .post(`/api/invitations/${inviteToken}/join`)
        .send({ displayName: 'Field Guest', requestId: reqId }),
      request(appCtx.app)
        .post(`/api/invitations/${inviteToken}/join`)
        .send({ displayName: 'Field Guest', requestId: reqId }),
    ]);

    expect([joinA.status, joinB.status].sort()).toEqual([200, 201]);
    expect(joinA.body.participant.id).toBe(joinB.body.participant.id);

    const rosterMsg = await rosterUpdate;
    expect(rosterMsg.participants).toHaveLength(2);

    // 4. Guest connects socket
    const guestSessionToken = joinA.body.sessionToken;
    const guestSocket = await connectIncidentSocket(baseUrl, guestSessionToken);
    const guestDisconnected = new Promise((resolve) => {
      guestSocket.once('disconnect', (reason) => resolve(reason));
    });

    // 5. Guest cannot close incident
    const guestClose = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/close`)
      .set('authorization', `Bearer ${guestSessionToken}`);
    expect(guestClose.status).toBe(403);

    // 6. Owner closes incident -> guest socket is disconnected
    const ownerClose = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/close`)
      .set('authorization', `Bearer ${ownerSessionToken}`);
    expect(ownerClose.status).toBe(200);
    expect(ownerClose.body.incident.status).toBe('closed');

    const reason = await guestDisconnected;
    expect(reason).toBe('io server disconnect');

    // 7. Closed invite & session are rejected afterwards
    const closedJoin = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Late Guest', requestId: randomUUID() });
    expect(closedJoin.status).toBe(410);

    const closedRoster = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/roster`)
      .set('authorization', `Bearer ${guestSessionToken}`);
    expect(closedRoster.status).toBe(401);

    // 8. Events recorded in incident_events (create, join, close)
    const events = await dbHandle.db
      .select()
      .from(schema.incidentEvents)
      .where(eq(schema.incidentEvents.incidentId, incident.id));
    const eventTypes = events.map((e) => e.eventType);
    expect(eventTypes).toContain('incident.created');
    expect(eventTypes).toContain('participant.joined');
    expect(eventTypes).toContain('incident.closed');

    ownerSocket.disconnect();
    guestSocket.disconnect();
  });
});
