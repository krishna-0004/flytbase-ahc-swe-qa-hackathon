import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { io as createClient } from 'socket.io-client';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDb, schema } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://cockpit:cockpit@localhost:5432/cockpit';
const OPERATOR_KEY = 'workflow-operator-key';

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

describe('M2/M4/M6 workflow (real PostgreSQL + Socket.IO)', () => {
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

  it('delivers missed instruction once on reconnect, deduplicates ack, isolates non-members, and blocks closed writes', async () => {
    // Incident A
    const incA = await request(appCtx.app)
      .post('/api/incidents')
      .set('x-operator-key', OPERATOR_KEY)
      .send({ name: 'Incident A', ownerName: 'Owner A' });
    expect(incA.status).toBe(201);
    const { incident, ownerSessionToken, inviteToken } = incA.body;

    // Incident B (non-member check)
    const incB = await request(appCtx.app)
      .post('/api/incidents')
      .set('x-operator-key', OPERATOR_KEY)
      .send({ name: 'Incident B', ownerName: 'Owner B' });
    expect(incB.status).toBe(201);
    const otherOwnerToken = incB.body.ownerSessionToken;

    // Guest joins A (currently disconnected — no socket)
    const joinRes = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Guest 1', requestId: randomUUID() });
    expect(joinRes.status).toBe(201);
    const guestToken = joinRes.body.sessionToken;
    const guestId = joinRes.body.participant.id;

    // Guest adds a point report
    const reportRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/reports`)
      .set('authorization', `Bearer ${guestToken}`)
      .send({ label: 'North gate', status: 'hazard', latitude: 18.56, longitude: 73.69 });
    expect(reportRes.status).toBe(201);
    expect(reportRes.body.report.label).toBe('North gate');

    // Guest cannot send emergency instruction
    const guestSend = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions`)
      .set('authorization', `Bearer ${guestToken}`)
      .send({ body: 'Unauthorized' });
    expect(guestSend.status).toBe(403);

    // Owner sends emergency instruction while guest is disconnected -> pending
    const sendRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ body: 'Hold position at gate' });
    expect(sendRes.status).toBe(201);
    const messageId = sendRes.body.instruction.id;
    expect(sendRes.body.instruction.receipts[0].status).toBe('pending');

    // Owner listens for delivered update when guest reconnects
    const ownerSocket = await connectIncidentSocket(baseUrl, ownerSessionToken);
    const deliveredEvent = new Promise((resolve) => {
      ownerSocket.once('incident:instruction_receipt', resolve);
    });

    // Disconnected guest reconnects -> receives missed instruction once & receipt moves to delivered
    const guestSocket = await connectIncidentSocket(baseUrl, guestToken);
    const deliveredMsg = await deliveredEvent;
    expect(deliveredMsg.messageId).toBe(messageId);
    expect(deliveredMsg.participantId).toBe(guestId);
    expect(deliveredMsg.status).toBe('delivered');

    const recovery = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/recovery`)
      .set('authorization', `Bearer ${guestToken}`);
    expect(recovery.status).toBe(200);
    expect(recovery.body.reports).toHaveLength(1);
    expect(recovery.body.instructions).toHaveLength(1);
    expect(recovery.body.instructions[0].id).toBe(messageId);
    expect(recovery.body.instructions[0].receipts[0].status).toBe('delivered');
    expect(recovery.body.timeline.length).toBeGreaterThanOrEqual(4);

    // Duplicate ack counts once
    const ack1 = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions/${messageId}/ack`)
      .set('authorization', `Bearer ${guestToken}`);
    const ack2 = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions/${messageId}/ack`)
      .set('authorization', `Bearer ${guestToken}`);
    expect(ack1.status).toBe(200);
    expect(ack2.status).toBe(200);
    expect(ack1.body.alreadyAcknowledged).toBe(false);
    expect(ack2.body.alreadyAcknowledged).toBe(true);
    expect(ack2.body.receipt.acknowledgedAt).toBe(ack1.body.receipt.acknowledgedAt);

    const ackEvents = await dbHandle.db
      .select()
      .from(schema.incidentEvents)
      .where(
        and(
          eq(schema.incidentEvents.incidentId, incident.id),
          eq(schema.incidentEvents.eventType, 'communication.instruction_acknowledged'),
        ),
      );
    expect(ackEvents).toHaveLength(1);

    // Non-members see nothing (unauthenticated -> 401, Incident B owner -> 403)
    for (const path of ['reports', 'instructions', 'recovery']) {
      const noAuth = await request(appCtx.app).get(`/api/incidents/${incident.id}/${path}`);
      expect(noAuth.status).toBe(401);
      const wrongMember = await request(appCtx.app)
        .get(`/api/incidents/${incident.id}/${path}`)
        .set('authorization', `Bearer ${otherOwnerToken}`);
      expect(wrongMember.status).toBe(403);
    }

    // Close incident -> no further writes allowed
    const closeRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/close`)
      .set('authorization', `Bearer ${ownerSessionToken}`);
    expect(closeRes.status).toBe(200);

    const closedReport = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/reports`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ label: 'Late', status: 'open', latitude: 18, longitude: 73 });
    expect(closedReport.status).toBe(401);

    const closedInstruction = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ body: 'Too late' });
    expect(closedInstruction.status).toBe(401);

    ownerSocket.disconnect();
    guestSocket.disconnect();
  });

  it('enrolls a late joiner into existing active instructions atomically without duplicates on retry', async () => {
    const inc = await request(appCtx.app)
      .post('/api/incidents')
      .set('x-operator-key', OPERATOR_KEY)
      .send({ name: 'Late Join Incident', ownerName: 'Owner' });
    expect(inc.status).toBe(201);
    const { incident, ownerSessionToken, inviteToken } = inc.body;

    // Owner sends instruction BEFORE late guest joins
    const sendRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/instructions`)
      .set('authorization', `Bearer ${ownerSessionToken}`)
      .send({ body: 'Hold at staging point' });
    expect(sendRes.status).toBe(201);
    const messageId = sendRes.body.instruction.id;

    // Late guest joins (plus duplicate retry with same requestId)
    const reqId = randomUUID();
    const join1 = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Late Guest', requestId: reqId });
    const join2 = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'Late Guest', requestId: reqId });
    expect(join1.status).toBe(201);
    expect(join2.status).toBe(200);
    const lateGuestId = join1.body.participant.id;
    const lateGuestToken = join1.body.sessionToken;

    // Recovery shows the instruction as pending (never backdated)
    const rec = await request(appCtx.app)
      .get(`/api/incidents/${incident.id}/recovery`)
      .set('authorization', `Bearer ${lateGuestToken}`);
    expect(rec.status).toBe(200);
    expect(rec.body.instructions).toHaveLength(1);
    expect(rec.body.instructions[0].id).toBe(messageId);
    expect(rec.body.instructions[0].receipts[0]).toMatchObject({
      participantId: lateGuestId,
      deliveredAt: null,
      acknowledgedAt: null,
      status: 'pending',
    });

    // Only one recipient row, one receipt row, and one late-enrollment event exist
    const recipients = await dbHandle.db
      .select()
      .from(schema.messageRecipients)
      .where(
        and(
          eq(schema.messageRecipients.incidentId, incident.id),
          eq(schema.messageRecipients.participantId, lateGuestId),
        ),
      );
    expect(recipients).toHaveLength(1);

    const lateEvents = await dbHandle.db
      .select()
      .from(schema.incidentEvents)
      .where(
        and(
          eq(schema.incidentEvents.incidentId, incident.id),
          eq(schema.incidentEvents.eventType, 'communication.instruction_assigned_late'),
        ),
      );
    expect(lateEvents).toHaveLength(1);

    // Closed incident still rejects new joins
    const closeRes = await request(appCtx.app)
      .post(`/api/incidents/${incident.id}/close`)
      .set('authorization', `Bearer ${ownerSessionToken}`);
    expect(closeRes.status).toBe(200);

    const closedJoin = await request(appCtx.app)
      .post(`/api/invitations/${inviteToken}/join`)
      .send({ displayName: 'After Close', requestId: randomUUID() });
    expect(closedJoin.status).toBe(410);
  });
});
