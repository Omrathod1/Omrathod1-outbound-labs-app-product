ALTER TABLE "campaign" ADD COLUMN "follow_up_waits" integer[] DEFAULT '{5,4}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "segment" ADD COLUMN "awareness" text DEFAULT 'problem_aware' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" DROP COLUMN "follow_up_days";