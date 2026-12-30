import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { io as createClient } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://cockpit:cockpit@localhost:5432/cockpit';
const OPERATOR_KEY = 'review-operator-key';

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

describe('M6 closed-incident read-only review (real PostgreSQL + Socket.IO)', () => {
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

  it('records ordered events with actor attribution, connect/disconnect/reconnect, denies guests, blocks closed writes, and survives fresh DB connection', async () => {
    // 1. Operator creates incident
    const createRes = await request(appCtx.app)
      .post('/api/incidents')
      .set('x-operator-key', OPERATOR_KEY)
      .send({ name: 'Review Drill', ownerName: 'Cmdr Alice' });
    expect(createRes.status).toBe(201);
    const { incident, ownerSessionToken, inviteToken } = createRes.body;

    // 2. Guest joins, connects, disconnects, reconnects
    const joinRes = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Responder Bob', requestId: randomUUID() });
    expect(joinRes.status).toBe(201);
    const guestToken = joinRes.body.sessionToken;

    const s1 = await connectIncidentSocket(baseUrl, guestToken);
    await new Promise((r) => setTimeout(r, 150));
    s1.disconnect();
    await new Promise((r) => setTimeout(r, 150));
    const s2 = await connectIncidentSocket(baseUrl, guestToken);
    await new Promise((r) => setTimeout(r, 150));

    // 3. Report, location share, instruction, and ack
    const rpt = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/reports`)
      .set('authorization', `Bearer ${guestToken}`)
      .send({ label: 'Hydrant', status: 'open', latitude: 18.56, longitude: 73.69 });
    expect(rpt.status).toBe(201);

    const loc = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/location`)
      .set('authorization', `Bearer ${guestToken}`)
      .send({ latitude: 18.561, longitude: 73.691, source: 'typed' });
    expect(loc.status).toBe(201);

    const ins = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ body: 'Verify hydrant' });
    expect(ins.status).toBe(201);
    const msgId = ins.body.instruction.id;

    const ack = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions/${msgId}/ack`)
      .set('authorization', `Bearer ${guestToken}`);
    expect(ack.status).toBe(200);

    // 4. Close incident
    const closeRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/close`)
      .set('authorization', `Bearer ${ownerSessionToken}`);
    expect(closeRes.status).toBe(200);
    s2.disconnect();

    // 5. Access denial: missing key, guest session, and invite token all get 403
    expect((await request(appCtx.app).get(`/api/incidents/${incident.id}/review`)).status).toBe(403);
    expect(
      (await request(appCtx.app).get(`/api/incidents/${incident.id}/review`).set('authorization', `Bearer ${guestToken}`)).status,
    ).toBe(403);
    expect(
      (await request(appCtx.app).get(`/api/incidents/${incident.id}/review`).set('x-operator-key', inviteToken)).status,
    ).toBe(403);

    // 6. No writes allowed after close
    expect(
      (
        await request(appCtx.app)
          .post(`/api/incidents/${incident.id}/reports`)
          .set('authorization', `Bearer ${ownerSessionToken}`)
          .send({ label: 'Late', status: 'open', latitude: 18, longitude: 73 })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(appCtx.app)
          .post(`/api/incidents/${incident.id}/location`)
          .set('authorization', `Bearer ${ownerSessionToken}`)
          .send({ latitude: 18, longitude: 73, source: 'typed' })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(appCtx.app)
          .post(`/api/incidents/${incident.id}/instructions`)
          .set('authorization', `Bearer ${ownerSessionToken}`)
          .send({ body: 'Late' })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(appCtx.app)
          .post(`/api/invitations/${inviteToken}/join`)
          .send({ displayName: 'Late', requestId: randomUUID() })
      ).status,
    ).toBe(410);

    // 7. Review survives fresh DB pool / app instance restart
    const freshDb = createDb(DATABASE_URL);
    const freshApp = createApp({
      db: freshDb.db,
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

    try {
      const reviewRes = await request(freshApp.app)
        .get(`/api/incidents/${incident.id}/review`)
        .set('x-operator-key', OPERATOR_KEY);
      expect(reviewRes.status).toBe(200);
      const rev = reviewRes.body;

      expect(rev.incident.status).toBe('closed');
      expect(rev.attendance).toHaveLength(2);
      expect(rev.reports).toHaveLength(1);
      expect(rev.locationHistory).toHaveLength(1);
      expect(rev.instructions).toHaveLength(1);
      expect(rev.instructions[0].receipts[0].acknowledgedAt).toBeTruthy();

      // Strictly increasing sequence order
      const seqs = rev.timeline.map((e) => e.sequence);
      for (let i = 1; i < seqs.length; i += 1) {
        expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
      }

      const types = rev.timeline.map((e) => e.eventType);
      expect(types).toContain('incident.created');
      expect(types).toContain('participant.joined');
      expect(types).toContain('participant.connected');
      expect(types).toContain('participant.disconnected');
      expect(types).toContain('participant.reconnected');
      expect(types).toContain('map.report_added');
      expect(types).toContain('map.location_updated');
      expect(types).toContain('communication.instruction_sent');
      expect(types).toContain('communication.instruction_acknowledged');
      expect(types).toContain('incident.closed');

      const ackEvent = rev.timeline.find((e) => e.eventType === 'communication.instruction_acknowledged');
      expect(ackEvent.actorName).toBe('Responder Bob');
      const sentEvent = rev.timeline.find((e) => e.eventType === 'communication.instruction_sent');
      expect(sentEvent.actorName).toBe('Cmdr Alice');
    } finally {
      freshApp.io.close();
      await freshDb.close();
    }
  });
});
