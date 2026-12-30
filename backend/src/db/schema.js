import {
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * M1: incidents root table. Holds the per-incident event sequence counter.
 */
export const incidents = pgTable('incidents', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ownerParticipantId: text('owner_participant_id'),
  status: text('status').notNull().default('active'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  currentGeometryRef: text('current_geometry_ref'),
  latestEventNumber: integer('latest_event_number').notNull().default(0),
});

/**
 * M1: teams scoped to an incident.
 */
export const teams = pgTable(
  'teams',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').notNull(),
    restrictedMembership: boolean('restricted_membership').notNull().default(false),
  },
  (t) => [unique('teams_incident_id_uq').on(t.incidentId, t.id)],
);

/**
 * M1: participants admitted to an incident.
 */
export const participants = pgTable(
  'participants',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    teamId: text('team_id'),
    assignedRole: text('assigned_role').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull(),
    leftAt: timestamp('left_at', { withTimezone: true }),
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (t) => [
    unique('participants_incident_id_uq').on(t.incidentId, t.id),
    foreignKey({
      columns: [t.incidentId, t.teamId],
      foreignColumns: [teams.incidentId, teams.id],
      name: 'participants_team_scope_fk',
    }),
  ],
);

/**
 * M1: guest invitations with hashed token digests.
 */
export const invitations = pgTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    tokenDigest: text('token_digest').notNull().unique(),
    createdByParticipantId: text('created_by_participant_id').notNull(),
    restrictedTeamId: text('restricted_team_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.incidentId, t.createdByParticipantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'invitations_creator_scope_fk',
    }),
    foreignKey({
      columns: [t.incidentId, t.restrictedTeamId],
      foreignColumns: [teams.incidentId, teams.id],
      name: 'invitations_team_scope_fk',
    }),
  ],
);

/**
 * M1: participant sessions for resumable identity.
 */
export const participantSessions = pgTable(
  'participant_sessions',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    participantId: text('participant_id').notNull(),
    sessionDigest: text('session_digest').notNull().unique(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.incidentId, t.participantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'participant_sessions_participant_scope_fk',
    }),
    index('participant_sessions_incident_participant_idx').on(t.incidentId, t.participantId),
  ],
);

/**
 * M6: append-only incident event log with per-incident sequence ordering.
 */
export const incidentEvents = pgTable(
  'incident_events',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
    actorId: text('actor_id'),
    actorSource: text('actor_source').notNull(),
    eventType: text('event_type').notNull(),
    objectType: text('object_type'),
    objectId: text('object_id'),
    payload: jsonb('payload').notNull().default({}),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    visibility: text('visibility').notNull().default('incident'),
    requestId: text('request_id'),
  },
  (t) => [
    uniqueIndex('incident_events_incident_seq_uq').on(t.incidentId, t.sequence),
    uniqueIndex('incident_events_dedup_uq')
      .on(t.incidentId, t.actorId, t.requestId)
      .where(sql`${t.requestId} IS NOT NULL`),
    index('incident_events_incident_type_idx').on(t.incidentId, t.eventType),
  ],
);

/**
 * M2: incident point reports / map annotations.
 */
export const mapAnnotations = pgTable(
  'map_annotations',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    status: text('status').notNull().default('open'),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    authorParticipantId: text('author_participant_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.incidentId, t.authorParticipantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'map_annotations_author_scope_fk',
    }),
    index('map_annotations_incident_created_idx').on(t.incidentId, t.createdAt),
  ],
);

/**
 * M4: emergency instructions / messages scoped to an incident.
 */
export const messages = pgTable(
  'messages',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    authorParticipantId: text('author_participant_id').notNull(),
    body: text('body').notNull(),
    priority: text('priority').notNull().default('emergency'),
    audienceType: text('audience_type').notNull().default('all'),
    audienceTargetId: text('audience_target_id'),
    contextType: text('context_type'),
    contextId: text('context_id'),
    contextVersion: integer('context_version'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    unique('messages_incident_id_uq').on(t.incidentId, t.id),
    foreignKey({
      columns: [t.incidentId, t.authorParticipantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'messages_author_scope_fk',
    }),
    index('messages_incident_created_idx').on(t.incidentId, t.createdAt, t.id),
  ],
);

/**
 * M4: resolved recipient snapshot per message.
 */
export const messageRecipients = pgTable(
  'message_recipients',
  {
    messageId: text('message_id').notNull(),
    incidentId: text('incident_id').notNull(),
    participantId: text('participant_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.participantId], name: 'message_recipients_pk' }),
    foreignKey({
      columns: [t.incidentId, t.messageId],
      foreignColumns: [messages.incidentId, messages.id],
      name: 'message_recipients_msg_scope_fk',
    }),
    foreignKey({
      columns: [t.incidentId, t.participantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'message_recipients_part_scope_fk',
    }),
  ],
);

/**
 * M4: per-recipient delivery and acknowledgement timestamps.
 */
export const messageReceipts = pgTable(
  'message_receipts',
  {
    messageId: text('message_id').notNull(),
    incidentId: text('incident_id').notNull(),
    participantId: text('participant_id').notNull(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.participantId], name: 'message_receipts_pk' }),
    foreignKey({
      columns: [t.incidentId, t.messageId],
      foreignColumns: [messages.incidentId, messages.id],
      name: 'message_receipts_msg_scope_fk',
    }),
    foreignKey({
      columns: [t.incidentId, t.participantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'message_receipts_part_scope_fk',
    }),
  ],
);

/**
 * M2: participant location updates linked to incident event sequence.
 */
export const locationHistory = pgTable(
  'location_history',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    participantId: text('participant_id').notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    source: text('source').notNull().default('gps'),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull(),
    sequence: integer('sequence').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.incidentId, t.participantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'location_history_part_scope_fk',
    }),
    index('location_history_incident_part_time_idx').on(t.incidentId, t.participantId, t.capturedAt),
  ],
);

/**
 * M6/M3: periodic telemetry samples (position + battery) captured while an incident is active.
 */
export const telemetryHistory = pgTable(
  'telemetry_history',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    attribute: text('attribute').notNull(),
    payload: jsonb('payload').notNull(),
    sampledAt: timestamp('sampled_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('telemetry_history_incident_device_time_idx').on(
      t.incidentId,
      t.deviceId,
      t.attribute,
      t.sampledAt,
    ),
  ],
);

/**
 * M2: versioned lines, areas, and incident boundaries.
 */
export const mapShapes = pgTable(
  'map_shapes',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    coordinates: jsonb('coordinates').notNull(),
    version: integer('version').notNull().default(1),
    authorParticipantId: text('author_participant_id').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    active: boolean('active').notNull().default(true),
  },
  (t) => [
    foreignKey({
      columns: [t.incidentId, t.authorParticipantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'map_shapes_author_scope_fk',
    }),
    index('map_shapes_incident_idx').on(t.incidentId),
  ],
);

/**
 * M5/tasks: guest requests asking the drone team to inspect a map location.
 */
export const droneRequests = pgTable(
  'drone_requests',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    requesterParticipantId: text('requester_participant_id').notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    note: text('note').notNull().default(''),
    status: text('status').notNull().default('pending'),
    assignedDroneId: text('assigned_drone_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.incidentId, t.requesterParticipantId],
      foreignColumns: [participants.incidentId, participants.id],
      name: 'drone_requests_requester_scope_fk',
    }),
    index('drone_requests_incident_idx').on(t.incidentId, t.createdAt),
  ],
);
