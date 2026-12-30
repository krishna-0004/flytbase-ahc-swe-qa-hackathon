import { asc, eq, and } from 'drizzle-orm';
import { droneRequests, incidents, participants } from '../../db/schema.js';

/**
 * SQL-only repository for M5 drone inspection requests.
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase<any>} db
 */
export function createTasksRepository(db) {
  return {
    async lockIncidentForUpdate(tx, incidentId) {
      const [row] = await tx.select().from(incidents).where(eq(incidents.id, incidentId)).for('update');
      return row ?? null;
    },

    async insertDroneRequest(tx, values) {
      const [row] = await tx.insert(droneRequests).values(values).returning();
      return row;
    },

    async updateDroneRequest(tx, incidentId, requestId, values) {
      const [row] = await tx
        .update(droneRequests)
        .set(values)
        .where(and(eq(droneRequests.incidentId, incidentId), eq(droneRequests.id, requestId)))
        .returning();
      return row ?? null;
    },

    async listDroneRequests(incidentId) {
      return db
        .select({
          id: droneRequests.id,
          incidentId: droneRequests.incidentId,
          requesterParticipantId: droneRequests.requesterParticipantId,
          requesterName: participants.displayName,
          latitude: droneRequests.latitude,
          longitude: droneRequests.longitude,
          note: droneRequests.note,
          status: droneRequests.status,
          assignedDroneId: droneRequests.assignedDroneId,
          createdAt: droneRequests.createdAt,
          updatedAt: droneRequests.updatedAt,
        })
        .from(droneRequests)
        .innerJoin(participants, eq(participants.id, droneRequests.requesterParticipantId))
        .where(eq(droneRequests.incidentId, incidentId))
        .orderBy(asc(droneRequests.createdAt), asc(droneRequests.id));
    },
  };
}
