import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { io as createClient } from 'socket.io-client';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDb, schema } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://cockpit:cockpit@localhost:5432/cockpit';
const OPERATOR_KEY = 'teams-operator-key';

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

describe('M1/M4 teams, targeted messaging, and voluntary Leave (real PostgreSQL + Socket.IO)', () => {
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
    baseUrl = `http://127.0.0.1:${appCtx.httpServer.address().port}`;
  });

  afterAll(async () => {
    appCtx?.io?.close();
    await new Promise((resolve) => appCtx?.httpServer?.close(resolve));
    await dbHandle?.close();
  });

  it('isolates private and team messages on socket and recovery, filters late joiners by team, and records Leave vs Disconnect', async () => {
    const inc = await request(appCtx.app)
      .post('/api/incidents')
      .set('x-operator-key', OPERATOR_KEY)
      .send({ name: 'Team Isolation Drill', ownerName: 'Cmdr' });
    expect(inc.status).toBe(201);
    const { incident, ownerSessionToken, inviteToken } = inc.body;

    // Join Fire guest and Medical guest
    const fireJoin = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Fire 1', team: 'Fire', requestId: randomUUID() });
    const medJoin = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Med 1', team: 'Medical', requestId: randomUUID() });
    expect(fireJoin.status).toBe(201);
    expect(medJoin.status).toBe(201);

    const fireToken = fireJoin.body.sessionToken;
    const fireId = fireJoin.body.participant.id;
    const medToken = medJoin.body.sessionToken;

    const fireSocket = await connectIncidentSocket(baseUrl, fireToken);
    const medSocket = await connectIncidentSocket(baseUrl, medToken);

    const fireReceived = [];
    const medReceived = [];
    fireSocket.on('incident:instruction', (m) => fireReceived.push(m.body));
    medSocket.on('incident:instruction', (m) => medReceived.push(m.body));

    // 1. Private message to Fire 1 only -> Med 1 must NOT receive it on socket or recovery
    const privRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ body: 'Private for Fire 1', priority: 'normal', audienceType: 'person', audienceTargetId: fireId });
    expect(privRes.status).toBe(201);

    // 2. Team message to Fire -> Med 1 must NOT receive it
    const teamRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ body: 'Fire team order', priority: 'emergency', audienceType: 'team', audienceTargetId: 'Fire' });
    expect(teamRes.status).toBe(201);

    await new Promise((r) => setTimeout(r, 150));
    expect(fireReceived).toContain('Private for Fire 1');
    expect(fireReceived).toContain('Fire team order');
    expect(medReceived).toHaveLength(0);

    const medRec = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/recovery`)
      .set('authorization', `Bearer ${medToken}`);
    expect(medRec.status).toBe(200);
    expect(medRec.body.instructions).toHaveLength(0);

    // 3. Late joiner on Fire team gets Fire team order, NOT Private for Fire 1
    const fireLate = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Fire 2', team: 'Fire', requestId: randomUUID() });
    expect(fireLate.status).toBe(201);
    const fireLateRec = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/recovery`)
      .set('authorization', `Bearer ${fireLate.body.sessionToken}`);
    expect(fireLateRec.body.instructions.map((m) => m.body)).toEqual(['Fire team order']);

    // 4. Med 1 voluntarily leaves -> rejected on API, history shows participant.left (not disconnected)
    const leaveRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/leave`)
      .set('authorization', `Bearer ${medToken}`);
    expect(leaveRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 150));

    const medAfterLeave = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/recovery`)
      .set('authorization', `Bearer ${medToken}`);
    expect(medAfterLeave.status).toBe(401);

    const events = await dbHandle.db
      .select()
      .from(schema.incidentEvents)
      .where(eq(schema.incidentEvents.incidentId, incident.id));
    const medEvents = events.filter((e) => e.actorId === medJoin.body.participant.id).map((e) => e.eventType);
    expect(medEvents).toContain('participant.left');
    expect(medEvents).not.toContain('participant.disconnected');

    fireSocket.disconnect();
    medSocket.disconnect();
  });
});
