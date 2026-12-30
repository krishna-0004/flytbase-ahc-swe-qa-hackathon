import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  incidents,
  messageReceipts,
  messageRecipients,
  messages,
  participants,
  teams,
} from '../../db/schema.js';

/**
 * SQL-only repository for M4 emergency instructions and delivery/acknowledgement receipts.
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase<any>} db
 */
export function createCommunicationRepository(db) {
  return {
    async lockIncidentForUpdate(tx, incidentId) {
      const [row] = await tx.select().from(incidents).where(eq(incidents.id, incidentId)).for('update');
      return row ?? null;
    },

    async listActiveParticipants(tx, incidentId) {
      return tx
        .select({
          id: participants.id,
          displayName: participants.displayName,
          assignedRole: participants.assignedRole,
          team: teams.name,
        })
        .from(participants)
        .leftJoin(teams, eq(teams.id, participants.teamId))
        .where(
          and(
            eq(participants.incidentId, incidentId),
            isNull(participants.removedAt),
            isNull(participants.leftAt),
          ),
        )
        .orderBy(asc(participants.joinedAt), asc(participants.id));
    },

    async insertMessage(tx, values) {
      const [row] = await tx.insert(messages).values(values).returning();
      return row;
    },

    async listMessagesByIncident(txOrDb, incidentId) {
      return txOrDb
        .select({
          id: messages.id,
          audienceType: messages.audienceType,
          audienceTargetId: messages.audienceTargetId,
        })
        .from(messages)
        .where(eq(messages.incidentId, incidentId))
        .orderBy(asc(messages.createdAt), asc(messages.id));
    },

    async insertRecipients(tx, rows) {
      if (rows.length === 0) return [];
      return tx.insert(messageRecipients).values(rows).onConflictDoNothing().returning();
    },

    async insertReceipts(tx, rows) {
      if (rows.length === 0) return [];
      return tx.insert(messageReceipts).values(rows).onConflictDoNothing().returning();
    },

    async findReceipt(txOrDb, incidentId, messageId, participantId) {
      const [row] = await txOrDb
        .select()
        .from(messageReceipts)
        .where(
          and(
            eq(messageReceipts.incidentId, incidentId),
            eq(messageReceipts.messageId, messageId),
            eq(messageReceipts.participantId, participantId),
          ),
        );
      return row ?? null;
    },

    async markAcknowledgedIfUnset(tx, incidentId, messageId, participantId, now) {
      const [row] = await tx
        .update(messageReceipts)
        .set({
          acknowledgedAt: now,
          deliveredAt: now,
        })
        .where(
          and(
            eq(messageReceipts.incidentId, incidentId),
            eq(messageReceipts.messageId, messageId),
            eq(messageReceipts.participantId, participantId),
            isNull(messageReceipts.acknowledgedAt),
          ),
        )
        .returning();
      return row ?? null;
    },

    async markUndeliveredForParticipant(incidentId, participantId, now) {
      return db
        .update(messageReceipts)
        .set({ deliveredAt: now })
        .where(
          and(
            eq(messageReceipts.incidentId, incidentId),
            eq(messageReceipts.participantId, participantId),
            isNull(messageReceipts.deliveredAt),
          ),
        )
        .returning();
    },

    async listMessagesWithReceipts(incidentId) {
      const msgRows = await db
        .select()
        .from(messages)
        .where(eq(messages.incidentId, incidentId))
        .orderBy(asc(messages.createdAt), asc(messages.id));

      if (msgRows.length === 0) return [];

      const receiptRows = await db
        .select({
          messageId: messageReceipts.messageId,
          participantId: messageReceipts.participantId,
          displayName: participants.displayName,
          deliveredAt: messageReceipts.deliveredAt,
          acknowledgedAt: messageReceipts.acknowledgedAt,
        })
        .from(messageReceipts)
        .innerJoin(participants, eq(participants.id, messageReceipts.participantId))
        .where(eq(messageReceipts.incidentId, incidentId))
        .orderBy(asc(participants.displayName), asc(participants.id));

      const byMsg = new Map();
      for (const r of receiptRows) {
        const list = byMsg.get(r.messageId) ?? [];
        list.push({
          participantId: r.participantId,
          displayName: r.displayName,
          deliveredAt: r.deliveredAt,
          acknowledgedAt: r.acknowledgedAt,
          status: r.acknowledgedAt ? 'acknowledged' : r.deliveredAt ? 'delivered' : 'pending',
        });
        byMsg.set(r.messageId, list);
      }

      return msgRows.map((m) => ({
        ...m,
        receipts: byMsg.get(m.id) ?? [],
      }));
    },
  };
}
