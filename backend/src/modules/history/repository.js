import { desc, eq } from 'drizzle-orm';
import { incidentEvents } from '../../db/schema.js';

/**
 * SQL-only repository for M6 incident timeline reads.
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase<any>} db
 */
export function createHistoryRepository(db) {
  return {
    async listRecentEvents(incidentId, limit = 30) {
      const rows = await db
        .select({
          id: incidentEvents.id,
          sequence: incidentEvents.sequence,
          actorId: incidentEvents.actorId,
          actorSource: incidentEvents.actorSource,
          eventType: incidentEvents.eventType,
          objectType: incidentEvents.objectType,
          objectId: incidentEvents.objectId,
          payload: incidentEvents.payload,
          occurredAt: incidentEvents.occurredAt,
        })
        .from(incidentEvents)
        .where(eq(incidentEvents.incidentId, incidentId))
        .orderBy(desc(incidentEvents.sequence))
        .limit(limit);
      return rows.reverse();
    },
  };
}
