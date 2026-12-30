import { asc, desc, eq } from 'drizzle-orm';
import {
  incidentEvents,
  incidents,
  locationHistory,
  mapAnnotations,
  messageReceipts,
  messages,
  participants,
  telemetryHistory,
} from '../../db/schema.js';

/**
 * SQL-only repository for M6 incident timeline, telemetry sampling, and read-only review.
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

    async findIncidentById(txOrDb, incidentId) {
      const [row] = await txOrDb.select().from(incidents).where(eq(incidents.id, incidentId));
      return row ?? null;
    },

    async listActiveIncidents() {
      return db.select({ id: incidents.id }).from(incidents).where(eq(incidents.status, 'active'));
    },

    async insertTelemetrySamples(rows) {
      if (rows.length === 0) return;
      await db.insert(telemetryHistory).values(rows);
    },

    /**
     * Loads the complete read-only review bundle for an incident.
     * @param {string} incidentId
     */
    async loadReviewBundle(incidentId) {
      const incident = await this.findIncidentById(db, incidentId);
      if (!incident) return null;

      const [partRows, eventRows, reportRows, msgRows, receiptRows, locRows, telRows] = await Promise.all([
        db
          .select()
          .from(participants)
          .where(eq(participants.incidentId, incidentId))
          .orderBy(asc(participants.joinedAt), asc(participants.id)),
        db
          .select()
          .from(incidentEvents)
          .where(eq(incidentEvents.incidentId, incidentId))
          .orderBy(asc(incidentEvents.sequence)),
        db
          .select({
            id: mapAnnotations.id,
            label: mapAnnotations.label,
            status: mapAnnotations.status,
            latitude: mapAnnotations.latitude,
            longitude: mapAnnotations.longitude,
            authorParticipantId: mapAnnotations.authorParticipantId,
            createdAt: mapAnnotations.createdAt,
          })
          .from(mapAnnotations)
          .where(eq(mapAnnotations.incidentId, incidentId))
          .orderBy(asc(mapAnnotations.createdAt), asc(mapAnnotations.id)),
        db
          .select()
          .from(messages)
          .where(eq(messages.incidentId, incidentId))
          .orderBy(asc(messages.createdAt), asc(messages.id)),
        db
          .select()
          .from(messageReceipts)
          .where(eq(messageReceipts.incidentId, incidentId)),
        db
          .select()
          .from(locationHistory)
          .where(eq(locationHistory.incidentId, incidentId))
          .orderBy(asc(locationHistory.sequence)),
        db
          .select()
          .from(telemetryHistory)
          .where(eq(telemetryHistory.incidentId, incidentId))
          .orderBy(asc(telemetryHistory.sampledAt), asc(telemetryHistory.deviceId)),
      ]);

      const nameById = new Map(partRows.map((p) => [p.id, p.displayName]));
      const receiptsByMsg = new Map();
      for (const r of receiptRows) {
        const list = receiptsByMsg.get(r.messageId) ?? [];
        list.push({
          participantId: r.participantId,
          displayName: nameById.get(r.participantId) ?? r.participantId,
          deliveredAt: r.deliveredAt,
          acknowledgedAt: r.acknowledgedAt,
          status: r.acknowledgedAt ? 'acknowledged' : r.deliveredAt ? 'delivered' : 'pending',
        });
        receiptsByMsg.set(r.messageId, list);
      }

      return {
        incident,
        attendance: partRows,
        timeline: eventRows.map((ev) => ({
          ...ev,
          actorName: ev.actorId ? (nameById.get(ev.actorId) ?? ev.actorId) : ev.actorSource,
        })),
        reports: reportRows.map((r) => ({
          ...r,
          authorName: nameById.get(r.authorParticipantId) ?? r.authorParticipantId,
        })),
        instructions: msgRows.map((m) => ({
          ...m,
          authorName: nameById.get(m.authorParticipantId) ?? m.authorParticipantId,
          receipts: receiptsByMsg.get(m.id) ?? [],
        })),
        locationHistory: locRows.map((l) => ({
          ...l,
          displayName: nameById.get(l.participantId) ?? l.participantId,
        })),
        telemetrySamples: telRows,
      };
    },
  };
}
