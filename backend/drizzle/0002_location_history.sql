CREATE TABLE IF NOT EXISTS "location_history" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "participant_id" text NOT NULL,
  "latitude" double precision NOT NULL,
  "longitude" double precision NOT NULL,
  "source" text DEFAULT 'gps' NOT NULL,
  "captured_at" timestamp with time zone NOT NULL,
  "sequence" integer NOT NULL,
  CONSTRAINT "location_history_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade,
  CONSTRAINT "location_history_part_scope_fk" FOREIGN KEY ("incident_id", "participant_id") REFERENCES "public"."participants"("incident_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "location_history_incident_part_time_idx" ON "location_history" ("incident_id", "participant_id", "captured_at");
