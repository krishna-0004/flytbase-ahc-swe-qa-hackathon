import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { canCloseIncident, canViewRoster } from './policy.js';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

function digestToken(raw) {
  return createHash('sha256').update(raw).digest('hex');
}

function generateToken() {
  return randomBytes(24).toString('base64url');
}

export class IncidentError extends Error {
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
 * M1 incident lifecycle, invitation, membership, and session service.
 * @param {{
 *   repo: ReturnType<import('./repository.js').createIncidentRepository>,
 *   withTransaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T>,
 *   eventWriter: { append: (tx: any, event: any) => Promise<any> },
 *   clock: () => number,
 *   onRosterChange?: (incidentId: string, participants: any[]) => void,
 *   onIncidentClosed?: (incidentId: string) => void,
 *   onParticipantLeft?: (incidentId: string, participantId: string) => void,
 *   onParticipantJoinedInTx?: (tx: any, ctx: { incidentId: string, participant: any, now: Date }) => Promise<void>,
 * }} deps
 */
export function createIncidentService({
  repo,
  withTransaction,
  eventWriter,
  clock,
  onRosterChange,
  onIncidentClosed,
  onParticipantLeft,
  onParticipantJoinedInTx,
}) {
  return {
    /**
     * Starts a new incident, creates its owner participant, owner session, and guest invite link.
     * @param {{ name: string, ownerName?: string }} input
     */
    async createIncident({ name, ownerName = 'Operator' }) {
      const now = new Date(clock());
      const incidentId = `inc-${randomUUID()}`;
      const ownerId = `part-${randomUUID()}`;
      const inviteId = `inv-${randomUUID()}`;
      const sessionId = `sess-${randomUUID()}`;
      const ownerSessionToken = generateToken();
      const inviteToken = generateToken();

      const result = await withTransaction(async (tx) => {
        await repo.insertIncident(tx, {
          id: incidentId,
          name,
          status: 'active',
          startedAt: now,
        });

        const owner = await repo.insertParticipant(tx, {
          id: ownerId,
          incidentId,
          displayName: ownerName,
          assignedRole: 'owner',
          joinedAt: now,
        });

        const incident = await repo.setOwner(tx, incidentId, owner.id);

        await repo.insertInvitation(tx, {
          id: inviteId,
          incidentId,
          tokenDigest: digestToken(inviteToken),
          createdByParticipantId: owner.id,
          createdAt: now,
          expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
        });

        await repo.insertSession(tx, {
          id: sessionId,
          incidentId,
          participantId: owner.id,
          sessionDigest: digestToken(ownerSessionToken),
          issuedAt: now,
          expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
          lastSeenAt: now,
        });

        await eventWriter.append(tx, {
          incidentId,
          actorId: owner.id,
          actorSource: 'participant',
          eventType: 'incident.created',
          objectType: 'incident',
          objectId: incidentId,
          payload: { name },
          occurredAt: now,
        });

        return { incident, owner };
      });

      return {
        incident: result.incident,
        owner: result.owner,
        ownerSessionToken,
        inviteToken,
      };
    },

    /**
     * Looks up invitation metadata safely inside a transaction read.
     * @param {string} inviteToken
     */
    async inspectInvitation(inviteToken) {
      return withTransaction(async (tx) => {
        const invite = await repo.findInvitationByDigest(tx, digestToken(inviteToken));
        if (!invite) throw new IncidentError(404, 'invitation not found');
        const now = clock();
        if (invite.revokedAt || invite.expiresAt.getTime() <= now) {
          throw new IncidentError(410, 'invitation expired or revoked');
        }
        const incident = await repo.findIncidentById(tx, invite.incidentId);
        if (!incident || incident.status !== 'active') {
          throw new IncidentError(410, 'incident is closed');
        }
        return { incidentId: incident.id, incidentName: incident.name, status: incident.status };
      });
    },

    /**
     * Joins a guest to an active incident using an invite token. Idempotent per (invitation, requestId).
     * @param {{ inviteToken: string, displayName: string, requestId: string, team?: string }} input
     */
    async joinIncident({ inviteToken, displayName, requestId, team }) {
      const now = new Date(clock());
      const outcome = await withTransaction(async (tx) => {
        const invite = await repo.findInvitationByDigest(tx, digestToken(inviteToken));
        if (!invite) throw new IncidentError(404, 'invitation not found');

        const incident = await repo.lockIncidentForUpdate(tx, invite.incidentId);
        if (!incident || incident.status !== 'active') {
          throw new IncidentError(410, 'incident is closed');
        }
        if (invite.revokedAt || invite.expiresAt.getTime() <= now.getTime()) {
          throw new IncidentError(410, 'invitation expired or revoked');
        }

        const existingJoin = await repo.findJoinEventByRequestId(tx, incident.id, invite.id, requestId);
        if (existingJoin && existingJoin.objectId) {
          const existingParticipant = await repo.findParticipantById(tx, incident.id, existingJoin.objectId);
          if (existingParticipant) {
            const retrySessionToken = generateToken();
            await repo.insertSession(tx, {
              id: `sess-${randomUUID()}`,
              incidentId: incident.id,
              participantId: existingParticipant.id,
              sessionDigest: digestToken(retrySessionToken),
              issuedAt: now,
              expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
              lastSeenAt: now,
            });
            return {
              incident,
              participant: existingParticipant,
              sessionToken: retrySessionToken,
              alreadyJoined: true,
            };
          }
        }

        let teamRow = null;
        if (team) {
          teamRow = await repo.ensureTeam(tx, incident.id, team);
        }

        const participantId = `part-${randomUUID()}`;
        const participant = await repo.insertParticipant(tx, {
          id: participantId,
          incidentId: incident.id,
          displayName,
          teamId: teamRow?.id ?? null,
          assignedRole: 'guest',
          joinedAt: now,
        });
        const participantWithTeam = { ...participant, team: teamRow?.name ?? null };

        const sessionToken = generateToken();
        await repo.insertSession(tx, {
          id: `sess-${randomUUID()}`,
          incidentId: incident.id,
          participantId: participant.id,
          sessionDigest: digestToken(sessionToken),
          issuedAt: now,
          expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
          lastSeenAt: now,
        });

        await eventWriter.append(tx, {
          incidentId: incident.id,
          actorId: invite.id,
          actorSource: 'participant',
          eventType: 'participant.joined',
          objectType: 'participant',
          objectId: participant.id,
          payload: { displayName, role: 'guest', team: teamRow?.name ?? null },
          occurredAt: now,
          requestId,
        });

        await onParticipantJoinedInTx?.(tx, { incidentId: incident.id, participant: participantWithTeam, now });

        return { incident, participant: participantWithTeam, sessionToken, alreadyJoined: false };
      });

      if (!outcome.alreadyJoined && onRosterChange) {
        const roster = await repo.listParticipants(outcome.incident.id);
        onRosterChange(outcome.incident.id, roster);
      }

      return outcome;
    },

    /**
     * Authenticates an active session token for an open incident.
     * @param {string} rawSessionToken
     * @returns {Promise<{ incident: any, participant: any, session: any } | null>}
     */
    async authenticateSession(rawSessionToken) {
      if (!rawSessionToken || typeof rawSessionToken !== 'string') return null;
      const session = await repo.findActiveSessionByDigest(digestToken(rawSessionToken));
      if (!session) return null;
      if (session.expiresAt.getTime() <= clock()) return null;

      return withTransaction(async (tx) => {
        const incident = await repo.findIncidentById(tx, session.incidentId);
        if (!incident || incident.status !== 'active') return null;
        const participant = await repo.findParticipantById(tx, session.incidentId, session.participantId);
        if (!participant || participant.removedAt || participant.leftAt) return null;
        return { incident, participant, session };
      });
    },

    /**
     * Voluntarily leaves an active incident: records `participant.left` (distinct from disconnect),
     * revokes the participant's sessions, and disconnects their sockets.
     * @param {string} incidentId
     * @param {string} sessionToken
     */
    async leaveIncident(incidentId, sessionToken) {
      const auth = await this.authenticateSession(sessionToken);
      if (!auth) throw new IncidentError(401, 'invalid or closed session');
      if (auth.participant.incidentId !== incidentId) {
        throw new IncidentError(403, 'forbidden');
      }

      const now = new Date(clock());
      const updated = await withTransaction(async (tx) => {
        const incident = await repo.lockIncidentForUpdate(tx, incidentId);
        if (!incident || incident.status !== 'active') {
          throw new IncidentError(410, 'incident is closed');
        }
        const left = await repo.markParticipantLeft(tx, incidentId, auth.participant.id, now);
        await repo.revokeParticipantSessions(tx, incidentId, auth.participant.id, now);
        await eventWriter.append(tx, {
          incidentId,
          actorId: auth.participant.id,
          actorSource: 'participant',
          eventType: 'participant.left',
          objectType: 'participant',
          objectId: auth.participant.id,
          payload: { displayName: auth.participant.displayName },
          occurredAt: now,
        });
        return left;
      });

      onParticipantLeft?.(incidentId, auth.participant.id);
      if (onRosterChange) {
        const roster = await repo.listParticipants(incidentId);
        onRosterChange(incidentId, roster);
      }
      return { participant: updated };
    },

    /**
     * Returns the roster for an incident if the actor belongs to it.
     * @param {string} incidentId
     * @param {string} sessionToken
     */
    async getRoster(incidentId, sessionToken) {
      const auth = await this.authenticateSession(sessionToken);
      if (!auth) throw new IncidentError(401, 'invalid or closed session');
      if (!canViewRoster(auth.participant, incidentId)) {
        throw new IncidentError(403, 'forbidden');
      }
      const participants = await repo.listParticipants(incidentId);
      return { incident: auth.incident, participants };
    },

    /**
     * Closes an incident (owner only), revokes all sessions, appends event, and disconnects sockets.
     * @param {string} incidentId
     * @param {string} sessionToken
     */
    async closeIncident(incidentId, sessionToken) {
      const auth = await this.authenticateSession(sessionToken);
      if (!auth) throw new IncidentError(401, 'invalid or closed session');
      if (auth.participant.incidentId !== incidentId || !canCloseIncident(auth.participant)) {
        throw new IncidentError(403, 'only the incident owner can close');
      }

      const now = new Date(clock());
      const closed = await withTransaction(async (tx) => {
        const locked = await repo.lockIncidentForUpdate(tx, incidentId);
        if (!locked) throw new IncidentError(404, 'incident not found');
        if (locked.status === 'closed') throw new IncidentError(410, 'incident already closed');

        const updated = await repo.closeIncident(tx, incidentId, now);
        await repo.revokeIncidentSessions(tx, incidentId, now);

        await eventWriter.append(tx, {
          incidentId,
          actorId: auth.participant.id,
          actorSource: 'participant',
          eventType: 'incident.closed',
          objectType: 'incident',
          objectId: incidentId,
          payload: { closedBy: auth.participant.id },
          occurredAt: now,
        });

        return updated;
      });

      onIncidentClosed?.(incidentId);
      return { incident: closed };
    },
  };
}
