CREATE TYPE "public"."write_batch_status" AS ENUM('queued', 'held', 'submitted', 'ended', 'failed');--> statement-breakpoint
CREATE TABLE "write_batch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"campaign_id" uuid NOT NULL,
	"research_run_id" uuid NOT NULL,
	"requested_by_id" text,
	"status" "write_batch_status" DEFAULT 'queued' NOT NULL,
	"note" text,
	"released" boolean DEFAULT false NOT NULL,
	"provider_batch_id" text,
	"lead_count" integer DEFAULT 0 NOT NULL,
	"written" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"cost_micros" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "language" text DEFAULT 'English' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "sequence_steps" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "write_batch" ADD CONSTRAINT "write_batch_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_batch" ADD CONSTRAINT "write_batch_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_batch" ADD CONSTRAINT "write_batch_research_run_id_research_run_id_fk" FOREIGN KEY ("research_run_id") REFERENCES "public"."research_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_batch" ADD CONSTRAINT "write_batch_requested_by_id_user_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "write_batch_campaign_id_created_at_index" ON "write_batch" USING btree ("campaign_id","created_at");--> statement-breakpoint
CREATE INDEX "write_batch_status_index" ON "write_batch" USING btree ("status");