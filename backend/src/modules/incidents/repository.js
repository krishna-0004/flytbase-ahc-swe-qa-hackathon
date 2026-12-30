import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  incidentEvents,
  incidents,
  invitations,
  participants,
  participantSessions,
  teams,
} from '../../db/schema.js';

/**
 * SQL-only repository for M1 incident, participant, invitation, and session data.
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase<any>} db
 */
export function createIncidentRepository(db) {
  return {
    async lockIncidentForUpdate(tx, incidentId) {
      const [row] = await tx
        .select()
        .from(incidents)
        .where(eq(incidents.id, incidentId))
        .for('update');
      return row ?? null;
    },

    async insertIncident(tx, values) {
      const [row] = await tx.insert(incidents).values(values).returning();
      return row;
    },

    async setOwner(tx, incidentId, ownerParticipantId) {
      const [row] = await tx
        .update(incidents)
        .set({ ownerParticipantId })
        .where(eq(incidents.id, incidentId))
        .returning();
      return row;
    },

    async closeIncident(tx, incidentId, endedAt) {
      const [row] = await tx
        .update(incidents)
        .set({ status: 'closed', endedAt })
        .where(eq(incidents.id, incidentId))
        .returning();
      return row ?? null;
    },

    async insertParticipant(tx, values) {
      const [row] = await tx.insert(participants).values(values).returning();
      return row;
    },

    async findParticipantById(txOrDb, incidentId, participantId) {
      const [row] = await txOrDb
        .select()
        .from(participants)
        .where(and(eq(participants.incidentId, incidentId), eq(participants.id, participantId)));
      return row ?? null;
    },

    async ensureTeam(tx, incidentId, teamName) {
      const existing = await tx
        .select()
        .from(teams)
        .where(and(eq(teams.incidentId, incidentId), eq(teams.name, teamName)));
      if (existing[0]) return existing[0];
      const [created] = await tx
        .insert(teams)
        .values({
          id: `team-${incidentId}-${teamName.toLowerCase()}`,
          incidentId,
          name: teamName,
          type: teamName.toLowerCase(),
          restrictedMembership: false,
        })
        .onConflictDoNothing()
        .returning();
      if (created) return created;
      const [retry] = await tx
        .select()
        .from(teams)
        .where(and(eq(teams.incidentId, incidentId), eq(teams.name, teamName)));
      return retry;
    },

    async markParticipantLeft(tx, incidentId, participantId, leftAt) {
      const [row] = await tx
        .update(participants)
        .set({ leftAt })
        .where(and(eq(participants.incidentId, incidentId), eq(participants.id, participantId)))
        .returning();
      return row ?? null;
    },

    async revokeParticipantSessions(tx, incidentId, participantId, revokedAt) {
      await tx
        .update(participantSessions)
        .set({ revokedAt })
        .where(
          and(
            eq(participantSessions.incidentId, incidentId),
            eq(participantSessions.participantId, participantId),
            isNull(participantSessions.revokedAt),
          ),
        );
    },

    async listParticipants(incidentId) {
      return db
        .select({
          id: participants.id,
          incidentId: participants.incidentId,
          displayName: participants.displayName,
          teamId: participants.teamId,
          team: teams.name,
          assignedRole: participants.assignedRole,
          joinedAt: participants.joinedAt,
          leftAt: participants.leftAt,
          removedAt: participants.removedAt,
        })
        .from(participants)
        .leftJoin(teams, eq(teams.id, participants.teamId))
        .where(eq(participants.incidentId, incidentId))
        .orderBy(asc(participants.joinedAt), asc(participants.id));
    },

    async insertInvitation(tx, values) {
      const [row] = await tx.insert(invitations).values(values).returning();
      return row;
    },

    async findInvitationByDigest(txOrDb, tokenDigest) {
      const [row] = await txOrDb
        .select()
        .from(invitations)
        .where(eq(invitations.tokenDigest, tokenDigest));
      return row ?? null;
    },

    async findIncidentById(txOrDb, incidentId) {
      const [row] = await txOrDb
        .select()
        .from(incidents)
        .where(eq(incidents.id, incidentId));
      return row ?? null;
    },

    async insertSession(tx, values) {
      const [row] = await tx.insert(participantSessions).values(values).returning();
      return row;
    },

    async findActiveSessionByDigest(sessionDigest) {
      const [row] = await db
        .select()
        .from(participantSessions)
        .where(
          and(
            eq(participantSessions.sessionDigest, sessionDigest),
            isNull(participantSessions.revokedAt),
          ),
        );
      return row ?? null;
    },

    async revokeIncidentSessions(tx, incidentId, revokedAt) {
      await tx
        .update(participantSessions)
        .set({ revokedAt })
        .where(
          and(
            eq(participantSessions.incidentId, incidentId),
            isNull(participantSessions.revokedAt),
          ),
        );
    },

    async findJoinEventByRequestId(tx, incidentId, actorId, requestId) {
      const [row] = await tx
        .select()
        .from(incidentEvents)
        .where(
          and(
            eq(incidentEvents.incidentId, incidentId),
            eq(incidentEvents.actorId, actorId),
            eq(incidentEvents.requestId, requestId),
            eq(incidentEvents.eventType, 'participant.joined'),
          ),
        );
      return row ?? null;
    },
  };
}
