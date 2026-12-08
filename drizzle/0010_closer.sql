CREATE TABLE "closer_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"booking_url" text,
	"stop_whole_domain" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbound_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"campaign_id" uuid,
	"lead_id" uuid,
	"from_email" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"provider_message_id" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"reply_class" text,
	"confidence" double precision,
	"reason" text,
	"topics" text[] DEFAULT '{}'::text[] NOT NULL,
	"tone" jsonb,
	"entities" jsonb,
	"corrected_class" text,
	"corrected_by_id" text,
	"human_reason" text,
	"classified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbound_message_workspaceId_providerMessageId_unique" UNIQUE("workspace_id","provider_message_id")
);
--> statement-breakpoint
CREATE TABLE "reply_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"campaign_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"inbound_id" uuid NOT NULL,
	"kind" text DEFAULT 'answer' NOT NULL,
	"nudge_step" integer,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"facts_used" text[] DEFAULT '{}'::text[] NOT NULL,
	"problems" text[] DEFAULT '{}'::text[] NOT NULL,
	"auto_sent" boolean DEFAULT false NOT NULL,
	"approval_id" uuid,
	"approved_by_id" text,
	"send_after" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"provider_message_id" text,
	"send_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reply_message_send_requires_approval" CHECK ("reply_message"."status" not in ('approved', 'queued', 'sent') or "reply_message"."approval_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "reply_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"lead_id" uuid,
	"inbound_id" uuid,
	"kind" text NOT NULL,
	"note" text NOT NULL,
	"due_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppression" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"email" text NOT NULL,
	"reason" text NOT NULL,
	"inbound_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppression_workspaceId_email_unique" UNIQUE("workspace_id","email")
);
--> statement-breakpoint
ALTER TABLE "approval" ADD COLUMN "kind" text DEFAULT 'emails' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "auto_reply_approval_id" uuid;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "stop_reason" text;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "resume_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "closer_settings" ADD CONSTRAINT "closer_settings_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_message" ADD CONSTRAINT "inbound_message_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_message" ADD CONSTRAINT "inbound_message_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_message" ADD CONSTRAINT "inbound_message_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_message" ADD CONSTRAINT "inbound_message_corrected_by_id_user_id_fk" FOREIGN KEY ("corrected_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_message" ADD CONSTRAINT "reply_message_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_message" ADD CONSTRAINT "reply_message_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_message" ADD CONSTRAINT "reply_message_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_message" ADD CONSTRAINT "reply_message_inbound_id_inbound_message_id_fk" FOREIGN KEY ("inbound_id") REFERENCES "public"."inbound_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_message" ADD CONSTRAINT "reply_message_approved_by_id_user_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_message" ADD CONSTRAINT "reply_message_approval_same_campaign_fk" FOREIGN KEY ("approval_id","campaign_id") REFERENCES "public"."approval"("id","campaign_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_task" ADD CONSTRAINT "reply_task_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_task" ADD CONSTRAINT "reply_task_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_task" ADD CONSTRAINT "reply_task_inbound_id_inbound_message_id_fk" FOREIGN KEY ("inbound_id") REFERENCES "public"."inbound_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression" ADD CONSTRAINT "suppression_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression" ADD CONSTRAINT "suppression_inbound_id_inbound_message_id_fk" FOREIGN KEY ("inbound_id") REFERENCES "public"."inbound_message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbound_message_workspace_id_status_received_at_index" ON "inbound_message" USING btree ("workspace_id","status","received_at");--> statement-breakpoint
CREATE INDEX "inbound_message_lead_id_index" ON "inbound_message" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "reply_message_workspace_id_status_index" ON "reply_message" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "reply_message_lead_id_index" ON "reply_message" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "reply_task_workspace_id_done_at_index" ON "reply_task" USING btree ("workspace_id","done_at");--> statement-breakpoint
-- Like approved emails, an approved reply is frozen: what sends is exactly
-- what was approved, to the lead it was approved for.
CREATE FUNCTION reply_message_freeze_approved() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.approval_id IS NOT NULL AND (
       NEW.subject IS DISTINCT FROM OLD.subject
    OR NEW.body IS DISTINCT FROM OLD.body
    OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
    OR NEW.campaign_id IS DISTINCT FROM OLD.campaign_id
    OR NEW.approval_id IS DISTINCT FROM OLD.approval_id
  ) THEN
    RAISE EXCEPTION 'reply % is approved and cannot be changed', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reply_message_freeze_approved
  BEFORE UPDATE ON reply_message
  FOR EACH ROW EXECUTE FUNCTION reply_message_freeze_approved();
