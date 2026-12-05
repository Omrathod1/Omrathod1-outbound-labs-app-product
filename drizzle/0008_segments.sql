CREATE TABLE "segment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"research_run_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"why" text NOT NULL,
	"angle" text NOT NULL,
	"fit_score" integer NOT NULL,
	"fit" jsonb NOT NULL,
	"insight" jsonb NOT NULL,
	"language" text DEFAULT 'English' NOT NULL,
	"filters" jsonb NOT NULL,
	"rank" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "segment_id" uuid;--> statement-breakpoint
ALTER TABLE "segment" ADD CONSTRAINT "segment_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "segment" ADD CONSTRAINT "segment_research_run_id_research_run_id_fk" FOREIGN KEY ("research_run_id") REFERENCES "public"."research_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "segment_workspace_id_research_run_id_rank_index" ON "segment" USING btree ("workspace_id","research_run_id","rank");