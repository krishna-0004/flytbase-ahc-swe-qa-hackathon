import { randomUUID } from 'node:crypto';

export class CommunicationError extends Error {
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
 * M4 emergency instruction service with per-recipient Pending / Delivered / Acknowledged tracking.
 * @param {{
 *   repo: ReturnType<import('./repository.js').createCommunicationRepository>,
 *   withTransaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T>,
 *   eventWriter: { append: (tx: any, event: any) => Promise<any> },
 *   clock: () => number,
 *   emitToIncident?: (incidentId: string, event: string, payload: any) => void,
 *   emitToParticipant?: (participantId: string, event: string, payload: any) => void,
 *   isParticipantConnected?: (incidentId: string, participantId: string) => boolean,
 * }} deps
 */
export function createCommunicationService({
  repo,
  withTransaction,
  eventWriter,
  clock,
  emitToIncident,
  emitToParticipant,
  isParticipantConnected,
}) {
  return {
    /**
     * Sends a normal or emergency message to everyone, one team, or one person.
     * Recipients are resolved server-side at send time; socket emission is strictly per-recipient.
     * @param {{
     *   incidentId: string,
     *   participant: any,
     *   body: string,
     *   priority?: 'normal' | 'emergency',
     *   audienceType?: 'all' | 'team' | 'person',
     *   audienceTargetId?: string | null,
     *   requestId?: string,
     * }} input
     */
    async sendInstruction({
      incidentId,
      participant,
      body,
      priority = 'emergency',
      audienceType = 'all',
      audienceTargetId = null,
      contextType = null,
      contextId = null,
      contextVersion = null,
      requestId,
    }) {
      const now = new Date(clock());
      const messageId = `msg-${randomUUID()}`;

      const result = await withTransaction(async (tx) => {
        const incident = await repo.lockIncidentForUpdate(tx, incidentId);
        if (!incident) throw new CommunicationError(404, 'incident not found');
        if (incident.status !== 'active') throw new CommunicationError(410, 'incident is closed');

        const active = await repo.listActiveParticipants(tx, incidentId);
        let recipientsList;
        if (audienceType === 'all') {
          recipientsList = active.filter((p) => p.id !== participant.id);
        } else if (audienceType === 'team') {
          if (!audienceTargetId) throw new CommunicationError(400, 'team target is required');
          recipientsList = active.filter((p) => p.id !== participant.id && p.team === audienceTargetId);
        } else if (audienceType === 'person') {
          if (!audienceTargetId) throw new CommunicationError(400, 'person target is required');
          recipientsList = active.filter((p) => p.id === audienceTargetId && p.id !== participant.id);
        } else {
          throw new CommunicationError(400, 'invalid audienceType');
        }

        const message = await repo.insertMessage(tx, {
          id: messageId,
          incidentId,
          authorParticipantId: participant.id,
          body,
          priority,
          audienceType,
          audienceTargetId: audienceType === 'all' ? null : audienceTargetId,
          contextType: contextType ?? null,
          contextId: contextId ?? null,
          contextVersion: contextVersion ?? null,
          createdAt: now,
        });

        await repo.insertRecipients(
          tx,
          recipientsList.map((g) => ({ messageId, incidentId, participantId: g.id })),
        );

        const receipts = recipientsList.map((g) => {
          const connected = isParticipantConnected ? isParticipantConnected(incidentId, g.id) : false;
          return {
            messageId,
            incidentId,
            participantId: g.id,
            deliveredAt: connected ? now : null,
            acknowledgedAt: null,
          };
        });
        await repo.insertReceipts(tx, receipts);

        await eventWriter.append(tx, {
          incidentId,
          actorId: participant.id,
          actorSource: 'participant',
          eventType: 'communication.instruction_sent',
          objectType: 'message',
          objectId: messageId,
          payload: {
            body,
            priority,
            audienceType,
            audienceTargetId: audienceType === 'all' ? null : audienceTargetId,
            recipientCount: recipientsList.length,
          },
          occurredAt: now,
          requestId: requestId ?? null,
        });

        return {
          ...message,
          receipts: receipts.map((r, i) => ({
            participantId: r.participantId,
            displayName: recipientsList[i].displayName,
            deliveredAt: r.deliveredAt,
            acknowledgedAt: r.acknowledgedAt,
            status: r.deliveredAt ? 'delivered' : 'pending',
          })),
        };
      });

      // Emit strictly to intended recipients + sender so private/team messages never leak.
      if (emitToParticipant) {
        for (const r of result.receipts) {
          emitToParticipant(r.participantId, 'incident:instruction', result);
        }
        emitToParticipant(participant.id, 'incident:instruction', result);
      } else {
        emitToIncident?.(incidentId, 'incident:instruction', result);
      }
      return result;
    },

    /**
     * Acknowledges an instruction once for the given recipient (duplicate ack is a no-op).
     * @param {{ incidentId: string, participant: any, messageId: string }} input
     */
    async acknowledge({ incidentId, participant, messageId }) {
      const now = new Date(clock());
      const outcome = await withTransaction(async (tx) => {
        const incident = await repo.lockIncidentForUpdate(tx, incidentId);
        if (!incident) throw new CommunicationError(404, 'incident not found');
        if (incident.status !== 'active') throw new CommunicationError(410, 'incident is closed');

        const existing = await repo.findReceipt(tx, incidentId, messageId, participant.id);
        if (!existing) throw new CommunicationError(404, 'instruction recipient not found');

        const updated = await repo.markAcknowledgedIfUnset(tx, incidentId, messageId, participant.id, now);
        if (!updated) {
          return {
            alreadyAcknowledged: true,
            receipt: {
              messageId: existing.messageId,
              participantId: existing.participantId,
              deliveredAt: existing.deliveredAt,
              acknowledgedAt: existing.acknowledgedAt,
              status: 'acknowledged',
            },
          };
        }

        await eventWriter.append(tx, {
          incidentId,
          actorId: participant.id,
          actorSource: 'participant',
          eventType: 'communication.instruction_acknowledged',
          objectType: 'message',
          objectId: messageId,
          payload: { participantId: participant.id },
          occurredAt: now,
        });

        return {
          alreadyAcknowledged: false,
          receipt: {
            messageId: updated.messageId,
            participantId: updated.participantId,
            deliveredAt: updated.deliveredAt,
            acknowledgedAt: updated.acknowledgedAt,
            status: 'acknowledged',
          },
        };
      });

      if (!outcome.alreadyAcknowledged) {
        emitToIncident?.(incidentId, 'incident:instruction_receipt', {
          incidentId,
          ...outcome.receipt,
        });
      }
      return outcome;
    },

    /**
     * Marks any pending instructions for a reconnecting guest as delivered.
     * @param {string} incidentId
     * @param {string} participantId
     */
    async markDeliveredOnConnect(incidentId, participantId) {
      const now = new Date(clock());
      const updated = await repo.markUndeliveredForParticipant(incidentId, participantId, now);
      for (const r of updated) {
        emitToIncident?.(incidentId, 'incident:instruction_receipt', {
          incidentId,
          messageId: r.messageId,
          participantId: r.participantId,
          deliveredAt: r.deliveredAt,
          acknowledgedAt: r.acknowledgedAt,
          status: r.acknowledgedAt ? 'acknowledged' : 'delivered',
        });
      }
    },

    /**
     * Enrolls a newly joined guest into all existing active instructions inside the join transaction.
     * Receipts start as pending (never backdated) and duplicates are ignored via ON CONFLICT DO NOTHING.
     * @param {any} tx Active Drizzle transaction handle.
     * @param {{ incidentId: string, participant: any, now: Date }} ctx
     */
    async enrollLateJoinerInTx(tx, { incidentId, participant, now }) {
      const existingMessages = await repo.listMessagesByIncident(tx, incidentId);
      const eligible = existingMessages.filter(
        (m) =>
          m.audienceType === 'all' ||
          (m.audienceType === 'team' && participant.team && m.audienceTargetId === participant.team),
      );
      if (eligible.length === 0) return;

      const insertedRecipients = await repo.insertRecipients(
        tx,
        eligible.map((m) => ({
          messageId: m.id,
          incidentId,
          participantId: participant.id,
        })),
      );
      if (insertedRecipients.length === 0) return;

      await repo.insertReceipts(
        tx,
        insertedRecipients.map((r) => ({
          messageId: r.messageId,
          incidentId,
          participantId: participant.id,
          deliveredAt: null,
          acknowledgedAt: null,
        })),
      );

      for (const r of insertedRecipients) {
        await eventWriter.append(tx, {
          incidentId,
          actorId: participant.id,
          actorSource: 'system',
          eventType: 'communication.instruction_assigned_late',
          objectType: 'message',
          objectId: r.messageId,
          payload: { participantId: participant.id },
          occurredAt: now,
        });
      }
    },

    /**
     * Lists instructions visible to the given participant (owner sees all receipts; guest sees own).
     * @param {string} incidentId
     * @param {any} participant
     */
    async listInstructionsForParticipant(incidentId, participant) {
      const all = await repo.listMessagesWithReceipts(incidentId);
      if (participant.assignedRole === 'owner') return all;
      return all
        .filter(
          (m) =>
            m.authorParticipantId === participant.id ||
            m.receipts.some((r) => r.participantId === participant.id),
        )
        .map((m) =>
          m.authorParticipantId === participant.id
            ? m
            : { ...m, receipts: m.receipts.filter((r) => r.participantId === participant.id) },
        );
    },
  };
}
