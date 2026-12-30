CREATE TABLE IF NOT EXISTS "telemetry_history" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "device_id" text NOT NULL,
  "attribute" text NOT NULL,
  "payload" jsonb NOT NULL,
  "sampled_at" timestamp with time zone NOT NULL,
  CONSTRAINT "telemetry_history_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "telemetry_history_incident_device_time_idx" ON "telemetry_history" ("incident_id", "device_id", "attribute", "sampled_at");
