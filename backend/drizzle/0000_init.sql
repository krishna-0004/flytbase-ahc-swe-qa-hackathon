CREATE TABLE IF NOT EXISTS "incidents" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "owner_participant_id" text,
  "status" text DEFAULT 'active' NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "ended_at" timestamp with time zone,
  "current_geometry_ref" text,
  "latest_event_number" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "teams" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "name" text NOT NULL,
  "type" text NOT NULL,
  "restricted_membership" boolean DEFAULT false NOT NULL,
  CONSTRAINT "teams_incident_id_uq" UNIQUE("incident_id", "id"),
  CONSTRAINT "teams_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "participants" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "display_name" text NOT NULL,
  "team_id" text,
  "assigned_role" text NOT NULL,
  "joined_at" timestamp with time zone NOT NULL,
  "left_at" timestamp with time zone,
  "removed_at" timestamp with time zone,
  CONSTRAINT "participants_incident_id_uq" UNIQUE("incident_id", "id"),
  CONSTRAINT "participants_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade,
  CONSTRAINT "participants_team_scope_fk" FOREIGN KEY ("incident_id", "team_id") REFERENCES "public"."teams"("incident_id", "id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "invitations" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "token_digest" text NOT NULL,
  "created_by_participant_id" text NOT NULL,
  "restricted_team_id" text,
  "created_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  CONSTRAINT "invitations_token_digest_unique" UNIQUE("token_digest"),
  CONSTRAINT "invitations_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade,
  CONSTRAINT "invitations_creator_scope_fk" FOREIGN KEY ("incident_id", "created_by_participant_id") REFERENCES "public"."participants"("incident_id", "id"),
  CONSTRAINT "invitations_team_scope_fk" FOREIGN KEY ("incident_id", "restricted_team_id") REFERENCES "public"."teams"("incident_id", "id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "participant_sessions" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "participant_id" text NOT NULL,
  "session_digest" text NOT NULL,
  "issued_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "last_seen_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  CONSTRAINT "participant_sessions_session_digest_unique" UNIQUE("session_digest"),
  CONSTRAINT "participant_sessions_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade,
  CONSTRAINT "participant_sessions_participant_scope_fk" FOREIGN KEY ("incident_id", "participant_id") REFERENCES "public"."participants"("incident_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "participant_sessions_incident_participant_idx" ON "participant_sessions" ("incident_id", "participant_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "incident_events" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "sequence" integer NOT NULL,
  "actor_id" text,
  "actor_source" text NOT NULL,
  "event_type" text NOT NULL,
  "object_type" text,
  "object_id" text,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "visibility" text DEFAULT 'incident' NOT NULL,
  "request_id" text,
  CONSTRAINT "incident_events_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "incident_events_incident_seq_uq" ON "incident_events" ("incident_id", "sequence");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "incident_events_dedup_uq" ON "incident_events" ("incident_id", "actor_id", "request_id") WHERE "request_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incident_events_incident_type_idx" ON "incident_events" ("incident_id", "event_type");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_incident_event_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'incident_events is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "incident_events_immutable_trg" ON "incident_events";
--> statement-breakpoint
CREATE TRIGGER "incident_events_immutable_trg"
BEFORE UPDATE OR DELETE ON "incident_events"
FOR EACH ROW EXECUTE FUNCTION prevent_incident_event_mutation();
