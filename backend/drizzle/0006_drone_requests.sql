CREATE TABLE IF NOT EXISTS "drone_requests" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "requester_participant_id" text NOT NULL,
  "latitude" double precision NOT NULL,
  "longitude" double precision NOT NULL,
  "note" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "assigned_drone_id" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "drone_requests_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade,
  CONSTRAINT "drone_requests_requester_scope_fk" FOREIGN KEY ("incident_id", "requester_participant_id") REFERENCES "public"."participants"("incident_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drone_requests_incident_idx" ON "drone_requests" ("incident_id", "created_at");
