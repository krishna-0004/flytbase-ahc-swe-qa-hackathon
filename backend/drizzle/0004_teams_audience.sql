ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "audience_type" text DEFAULT 'all' NOT NULL;
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "audience_target_id" text;
