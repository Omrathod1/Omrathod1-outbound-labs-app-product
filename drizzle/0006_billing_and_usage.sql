CREATE TYPE "public"."billing_interval" AS ENUM('month', 'year');--> statement-breakpoint
CREATE TYPE "public"."billing_status" AS ENUM('trialing', 'active', 'past_due', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."plan" AS ENUM('trial', 'growth', 'scale');--> statement-breakpoint
CREATE TYPE "public"."top_up_status" AS ENUM('pending_payment', 'paid', 'failed');--> statement-breakpoint
CREATE TYPE "public"."usage_kind" AS ENUM('email', 'contact');--> statement-breakpoint
CREATE TABLE "top_up" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" "usage_kind" NOT NULL,
	"quantity" integer NOT NULL,
	"price_cents" integer NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"purchased_by_id" text NOT NULL,
	"status" "top_up_status" DEFAULT 'pending_payment' NOT NULL,
	"stripe_payment_intent_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "top_up_quantity_positive" CHECK ("top_up"."quantity" > 0),
	CONSTRAINT "top_up_price_not_negative" CHECK ("top_up"."price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "usage_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" "usage_kind" NOT NULL,
	"quantity" integer NOT NULL,
	"reference" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_quantity_positive" CHECK ("usage_event"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "workspace_billing" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"plan" "plan" DEFAULT 'trial' NOT NULL,
	"interval" "billing_interval" DEFAULT 'month' NOT NULL,
	"status" "billing_status" DEFAULT 'trialing' NOT NULL,
	"period_anchor" timestamp with time zone DEFAULT now() NOT NULL,
	"top_up_cap_cents" integer DEFAULT 0 NOT NULL,
	"stripe_customer_id" text,
	"stripe_subscription_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "top_up_cap_not_negative" CHECK ("workspace_billing"."top_up_cap_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "top_up" ADD CONSTRAINT "top_up_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "top_up" ADD CONSTRAINT "top_up_purchased_by_id_user_id_fk" FOREIGN KEY ("purchased_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_event" ADD CONSTRAINT "usage_event_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_billing" ADD CONSTRAINT "workspace_billing_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "top_up_workspace_id_period_start_index" ON "top_up" USING btree ("workspace_id","period_start");--> statement-breakpoint
CREATE INDEX "usage_event_workspace_id_kind_occurred_at_index" ON "usage_event" USING btree ("workspace_id","kind","occurred_at");