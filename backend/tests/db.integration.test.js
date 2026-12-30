import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, schema } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { createEventWriter, createTransactionRunner } from '../src/shared/index.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://cockpit:cockpit@localhost:5432/cockpit';

describe('database foundation (real PostgreSQL)', () => {
  let handle;
  let withTransaction;
  let eventWriter;

  beforeAll(async () => {
    handle = createDb(DATABASE_URL);
    await runMigrations(handle.db);
    withTransaction = createTransactionRunner(handle.db);
    eventWriter = createEventWriter({ clock: () => Date.parse('2026-12-30T11:00:00.000Z') });
  });

  afterAll(async () => {
    await handle?.close();
  });

  it('commits business change and event atomically in the same transaction', async () => {
    const incidentId = `inc-${randomUUID()}`;
    const participantId = `part-${randomUUID()}`;
    const now = new Date('2026-12-30T11:00:00.000Z');

    const event = await withTransaction(async (tx) => {
      await tx.insert(schema.incidents).values({
        id: incidentId,
        name: 'Atomic Commit Test',
        status: 'active',
        startedAt: now,
      });
      await tx.insert(schema.participants).values({
        id: participantId,
        incidentId,
        displayName: 'Commander',
        assignedRole: 'owner',
        joinedAt: now,
      });
      return eventWriter.append(tx, {
        incidentId,
        actorId: participantId,
        actorSource: 'participant',
        eventType: 'incident.started',
        objectType: 'incident',
        objectId: incidentId,
        payload: { name: 'Atomic Commit Test' },
      });
    });

    expect(event.sequence).toBe(1);
    const [inc] = await handle.db.select().from(schema.incidents).where(eq(schema.incidents.id, incidentId));
    const events = await handle.db
      .select()
      .from(schema.incidentEvents)
      .where(eq(schema.incidentEvents.incidentId, incidentId));

    expect(inc.latestEventNumber).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe(event.id);
  });

  it('rolls back both change and event when a failure occurs', async () => {
    const incidentId = `inc-${randomUUID()}`;
    const now = new Date('2026-12-30T11:00:00.000Z');

    await expect(
      withTransaction(async (tx) => {
        await tx.insert(schema.incidents).values({
          id: incidentId,
          name: 'Rollback Test',
          status: 'active',
          startedAt: now,
        });
        await eventWriter.append(tx, {
          incidentId,
          actorSource: 'system',
          eventType: 'incident.started',
          payload: {},
        });
        throw new Error('forced failure');
      }),
    ).rejects.toThrow('forced failure');

    const incs = await handle.db.select().from(schema.incidents).where(eq(schema.incidents.id, incidentId));
    const events = await handle.db
      .select()
      .from(schema.incidentEvents)
      .where(eq(schema.incidentEvents.incidentId, incidentId));

    expect(incs).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it('assigns unique sequential numbers under concurrent writes', async () => {
    const incidentId = `inc-${randomUUID()}`;
    const now = new Date('2026-12-30T11:00:00.000Z');

    await handle.db.insert(schema.incidents).values({
      id: incidentId,
      name: 'Concurrency Test',
      status: 'active',
      startedAt: now,
    });

    const total = 10;
    const written = await Promise.all(
      Array.from({ length: total }, (_, i) =>
        withTransaction(async (tx) =>
          eventWriter.append(tx, {
            incidentId,
            actorSource: 'system',
            eventType: 'test.concurrent',
            payload: { i },
          }),
        ),
      ),
    );

    const sequences = written.map((e) => e.sequence).sort((a, b) => a - b);
    expect(sequences).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const [inc] = await handle.db.select().from(schema.incidents).where(eq(schema.incidents.id, incidentId));
    expect(inc.latestEventNumber).toBe(total);
  });
});
