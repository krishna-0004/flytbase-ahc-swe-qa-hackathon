import { and, asc, desc, eq } from 'drizzle-orm';
import { incidentEvents, incidents, locationHistory, mapAnnotations, mapShapes, participants } from '../../db/schema.js';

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

    async insertLocation(tx, values) {
      const [row] = await tx.insert(locationHistory).values(values).returning();
      return row;
    },

    async listLatestLocations(incidentId) {
      const rows = await db
        .select({
          id: locationHistory.id,
          incidentId: locationHistory.incidentId,
          participantId: locationHistory.participantId,
          displayName: participants.displayName,
          latitude: locationHistory.latitude,
          longitude: locationHistory.longitude,
          source: locationHistory.source,
          capturedAt: locationHistory.capturedAt,
          sequence: locationHistory.sequence,
        })
        .from(locationHistory)
        .innerJoin(participants, eq(participants.id, locationHistory.participantId))
        .where(eq(locationHistory.incidentId, incidentId))
        .orderBy(desc(locationHistory.capturedAt), desc(locationHistory.sequence));

      const latestByParticipant = new Map();
      for (const r of rows) {
        if (!latestByParticipant.has(r.participantId)) {
          latestByParticipant.set(r.participantId, r);
        }
      }
      return Array.from(latestByParticipant.values());
    },

    async insertShape(tx, values) {
      const [row] = await tx.insert(mapShapes).values(values).returning();
      return row;
    },

    async findShapeById(txOrDb, incidentId, shapeId) {
      const [row] = await txOrDb
        .select()
        .from(mapShapes)
        .where(and(eq(mapShapes.incidentId, incidentId), eq(mapShapes.id, shapeId)));
      return row ?? null;
    },

    async updateShapeIfVersion(tx, incidentId, shapeId, expectedVersion, values) {
      const [row] = await tx
        .update(mapShapes)
        .set(values)
        .where(
          and(
            eq(mapShapes.incidentId, incidentId),
            eq(mapShapes.id, shapeId),
            eq(mapShapes.version, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async listShapes(incidentId) {
      return db
        .select({
          id: mapShapes.id,
          incidentId: mapShapes.incidentId,
          kind: mapShapes.kind,
          label: mapShapes.label,
          coordinates: mapShapes.coordinates,
          version: mapShapes.version,
          authorParticipantId: mapShapes.authorParticipantId,
          authorName: participants.displayName,
          updatedAt: mapShapes.updatedAt,
          active: mapShapes.active,
        })
        .from(mapShapes)
        .innerJoin(participants, eq(participants.id, mapShapes.authorParticipantId))
        .where(and(eq(mapShapes.incidentId, incidentId), eq(mapShapes.active, true)))
        .orderBy(asc(mapShapes.updatedAt), asc(mapShapes.id));
    },

    async findShapeVersionFromEvents(incidentId, shapeId, version) {
      const rows = await db
        .select()
        .from(incidentEvents)
        .where(
          and(
            eq(incidentEvents.incidentId, incidentId),
            eq(incidentEvents.objectType, 'map_shape'),
            eq(incidentEvents.objectId, shapeId),
          ),
        )
        .orderBy(asc(incidentEvents.sequence));
      for (const ev of rows) {
        if (ev.payload?.version === version) {
          return {
            id: shapeId,
            incidentId,
            version,
            kind: ev.payload.kind,
            label: ev.payload.label,
            coordinates: ev.payload.coordinates,
            occurredAt: ev.occurredAt,
            actorId: ev.actorId,
          };
        }
      }
      return null;
    },
  };
}
