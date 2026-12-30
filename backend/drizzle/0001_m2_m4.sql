CREATE TABLE IF NOT EXISTS "map_annotations" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "label" text NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "latitude" double precision NOT NULL,
  "longitude" double precision NOT NULL,
  "author_participant_id" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "map_annotations_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade,
  CONSTRAINT "map_annotations_author_scope_fk" FOREIGN KEY ("incident_id", "author_participant_id") REFERENCES "public"."participants"("incident_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "map_annotations_incident_created_idx" ON "map_annotations" ("incident_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "messages" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "author_participant_id" text NOT NULL,
  "body" text NOT NULL,
  "priority" text DEFAULT 'emergency' NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "messages_incident_id_uq" UNIQUE("incident_id", "id"),
  CONSTRAINT "messages_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade,
  CONSTRAINT "messages_author_scope_fk" FOREIGN KEY ("incident_id", "author_participant_id") REFERENCES "public"."participants"("incident_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_incident_created_idx" ON "messages" ("incident_id", "created_at", "id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "message_recipients" (
  "message_id" text NOT NULL,
  "incident_id" text NOT NULL,
  "participant_id" text NOT NULL,
  CONSTRAINT "message_recipients_pk" PRIMARY KEY ("message_id", "participant_id"),
  CONSTRAINT "message_recipients_msg_scope_fk" FOREIGN KEY ("incident_id", "message_id") REFERENCES "public"."messages"("incident_id", "id") ON DELETE cascade,
  CONSTRAINT "message_recipients_part_scope_fk" FOREIGN KEY ("incident_id", "participant_id") REFERENCES "public"."participants"("incident_id", "id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "message_receipts" (
  "message_id" text NOT NULL,
  "incident_id" text NOT NULL,
  "participant_id" text NOT NULL,
  "delivered_at" timestamp with time zone,
  "acknowledged_at" timestamp with time zone,
  CONSTRAINT "message_receipts_pk" PRIMARY KEY ("message_id", "participant_id"),
  CONSTRAINT "message_receipts_msg_scope_fk" FOREIGN KEY ("incident_id", "message_id") REFERENCES "public"."messages"("incident_id", "id") ON DELETE cascade,
  CONSTRAINT "message_receipts_part_scope_fk" FOREIGN KEY ("incident_id", "participant_id") REFERENCES "public"."participants"("incident_id", "id")
);
