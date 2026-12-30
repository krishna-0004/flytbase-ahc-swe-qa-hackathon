import { randomUUID } from 'node:crypto';

export class MapError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * M2 point report service.
 * @param {{
 *   repo: ReturnType<import('./repository.js').createMapRepository>,
 *   withTransaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T>,
 *   eventWriter: { append: (tx: any, event: any) => Promise<any> },
 *   clock: () => number,
 *   emitToIncident?: (incidentId: string, event: string, payload: any) => void,
 * }} deps
 */
export function createMapService({ repo, withTransaction, eventWriter, clock, emitToIncident }) {
  return {
    /**
     * Adds a point report to an active incident and records `map.report_added` atomically.
     * @param {{ incidentId: string, participant: any, label: string, status: string, latitude: number, longitude: number, requestId?: string }} input
     */
    async addReport({ incidentId, participant, label, status, latitude, longitude, requestId }) {
      const now = new Date(clock());
      const reportId = `rpt-${randomUUID()}`;

      const row = await withTransaction(async (tx) => {
        const incident = await repo.lockIncidentForUpdate(tx, incidentId);
        if (!incident) throw new MapError(404, 'incident not found');
        if (incident.status !== 'active') throw new MapError(410, 'incident is closed');

        const inserted = await repo.insertReport(tx, {
          id: reportId,
          incidentId,
          label,
          status,
          latitude,
          longitude,
          authorParticipantId: participant.id,
          createdAt: now,
        });

        await eventWriter.append(tx, {
          incidentId,
          actorId: participant.id,
          actorSource: 'participant',
          eventType: 'map.report_added',
          objectType: 'map_annotation',
          objectId: reportId,
          payload: { label, status, latitude, longitude },
          occurredAt: now,
          requestId: requestId ?? null,
        });

        return { ...inserted, authorName: participant.displayName };
      });

      emitToIncident?.(incidentId, 'incident:report', row);
      return row;
    },

    /**
     * Lists all point reports for an incident.
     * @param {string} incidentId
     */
    listReports(incidentId) {
      return repo.listReports(incidentId);
    },

    /**
     * Records a participant location change in `location_history` and `incident_events`.
     * @param {{ incidentId: string, participant: any, latitude: number, longitude: number, source: 'gps' | 'typed', capturedAt?: string }} input
     */
    async shareLocation({ incidentId, participant, latitude, longitude, source, capturedAt }) {
      const now = new Date(clock());
      const capturedDate = capturedAt ? new Date(capturedAt) : now;
      const locationId = `loc-${randomUUID()}`;

      const row = await withTransaction(async (tx) => {
        const incident = await repo.lockIncidentForUpdate(tx, incidentId);
        if (!incident) throw new MapError(404, 'incident not found');
        if (incident.status !== 'active') throw new MapError(410, 'incident is closed');

        const event = await eventWriter.append(tx, {
          incidentId,
          actorId: participant.id,
          actorSource: 'participant',
          eventType: 'map.location_updated',
          objectType: 'participant',
          objectId: participant.id,
          payload: { latitude, longitude, source },
          occurredAt: capturedDate,
        });

        const inserted = await repo.insertLocation(tx, {
          id: locationId,
          incidentId,
          participantId: participant.id,
          latitude,
          longitude,
          source,
          capturedAt: capturedDate,
          sequence: event.sequence,
        });

        return { ...inserted, displayName: participant.displayName };
      });

      emitToIncident?.(incidentId, 'incident:location', row);
      return row;
    },

    /**
     * Returns the latest location per participant for an incident.
     * @param {string} incidentId
     */
    listLatestLocations(incidentId) {
      return repo.listLatestLocations(incidentId);
    },
  };
}
