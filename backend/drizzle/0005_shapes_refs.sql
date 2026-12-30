CREATE TABLE IF NOT EXISTS "map_shapes" (
  "id" text PRIMARY KEY NOT NULL,
  "incident_id" text NOT NULL,
  "kind" text NOT NULL,
  "label" text NOT NULL,
  "coordinates" jsonb NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "author_participant_id" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  CONSTRAINT "map_shapes_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade,
  CONSTRAINT "map_shapes_author_scope_fk" FOREIGN KEY ("incident_id", "author_participant_id") REFERENCES "public"."participants"("incident_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "map_shapes_incident_idx" ON "map_shapes" ("incident_id");
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "context_type" text;
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "context_id" text;
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "context_version" integer;
