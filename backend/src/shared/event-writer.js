import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { incidentEvents, incidents } from '../db/schema.js';

/**
 * Creates an append-only incident event writer that allocates per-incident
 * sequence numbers inside the caller's database transaction.
 * @param {{ clock?: () => number }} [deps]
 */
export function createEventWriter({ clock = () => Date.now() } = {}) {
  return {
    /**
     * Allocates the next sequence for the incident and appends one event using `tx`.
     * @param {any} tx Active Drizzle transaction handle.
     * @param {{
     *   id?: string,
     *   incidentId: string,
     *   actorId?: string | null,
     *   actorSource: string,
     *   eventType: string,
     *   objectType?: string | null,
     *   objectId?: string | null,
     *   payload?: object,
     *   occurredAt?: Date,
     *   visibility?: string,
     *   requestId?: string | null,
     * }} event
     */
    async append(tx, event) {
      const [counter] = await tx
        .update(incidents)
        .set({ latestEventNumber: sql`${incidents.latestEventNumber} + 1` })
        .where(eq(incidents.id, event.incidentId))
        .returning({ sequence: incidents.latestEventNumber });

      if (!counter) {
        throw new Error(`Incident not found for event append: ${event.incidentId}`);
      }

      const now = new Date(clock());
      const [row] = await tx
        .insert(incidentEvents)
        .values({
          id: event.id ?? randomUUID(),
          incidentId: event.incidentId,
          sequence: counter.sequence,
          actorId: event.actorId ?? null,
          actorSource: event.actorSource,
          eventType: event.eventType,
          objectType: event.objectType ?? null,
          objectId: event.objectId ?? null,
          payload: event.payload ?? {},
          occurredAt: event.occurredAt ?? now,
          recordedAt: now,
          visibility: event.visibility ?? 'incident',
          requestId: event.requestId ?? null,
        })
        .returning();

      return row;
    },
  };
}
