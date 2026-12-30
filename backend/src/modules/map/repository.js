import { asc, eq } from 'drizzle-orm';
import { incidents, mapAnnotations, participants } from '../../db/schema.js';

/**
 * SQL-only repository for M2 map point reports.
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase<any>} db
 */
export function createMapRepository(db) {
  return {
    async lockIncidentForUpdate(tx, incidentId) {
      const [row] = await tx.select().from(incidents).where(eq(incidents.id, incidentId)).for('update');
      return row ?? null;
    },

    async insertReport(tx, values) {
      const [row] = await tx.insert(mapAnnotations).values(values).returning();
      return row;
    },

    async listReports(incidentId) {
      return db
        .select({
          id: mapAnnotations.id,
          incidentId: mapAnnotations.incidentId,
          label: mapAnnotations.label,
          status: mapAnnotations.status,
          latitude: mapAnnotations.latitude,
          longitude: mapAnnotations.longitude,
          authorParticipantId: mapAnnotations.authorParticipantId,
          authorName: participants.displayName,
          createdAt: mapAnnotations.createdAt,
        })
        .from(mapAnnotations)
        .innerJoin(participants, eq(participants.id, mapAnnotations.authorParticipantId))
        .where(eq(mapAnnotations.incidentId, incidentId))
        .orderBy(asc(mapAnnotations.createdAt), asc(mapAnnotations.id));
    },
  };
}
