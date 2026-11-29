ALTER TABLE "campaign" ADD COLUMN "follow_up_days" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "email_message" ADD COLUMN "provider_message_id" text;--> statement-breakpoint
ALTER TABLE "email_message" ADD COLUMN "send_error" text;