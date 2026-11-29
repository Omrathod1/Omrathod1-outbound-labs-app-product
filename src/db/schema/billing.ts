// U3: spend you can see before it happens. Subscription only (D10).
//
// What a workspace may use comes from its plan plus any paid top-ups.
// Sent emails are counted straight from email_message, so there's one
// source of truth. Contacts are counted from usage_event, written when the
// Prospector reveals a verified contact. Nothing here charges on its own:
// a top-up needs an owner's click and must fit under the cap they set.
import { check, index, integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organization, user } from "./auth";

export const PLANS = ["trial", "growth", "scale"] as const;
export type PlanId = (typeof PLANS)[number];
export const BILLING_INTERVALS = ["month", "year"] as const;
export const BILLING_STATUSES = ["trialing", "active", "past_due", "canceled"] as const;
export const USAGE_KINDS = ["email", "contact"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];
export const TOP_UP_STATUSES = ["pending_payment", "paid", "failed"] as const;

export const planEnum = pgEnum("plan", PLANS);
export const billingIntervalEnum = pgEnum("billing_interval", BILLING_INTERVALS);
export const billingStatusEnum = pgEnum("billing_status", BILLING_STATUSES);
export const usageKindEnum = pgEnum("usage_kind", USAGE_KINDS);
export const topUpStatusEnum = pgEnum("top_up_status", TOP_UP_STATUSES);

export const workspaceBilling = pgTable(
  "workspace_billing",
  {
    workspaceId: text()
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    plan: planEnum().notNull().default("trial"),
    interval: billingIntervalEnum().notNull().default("month"),
    status: billingStatusEnum().notNull().default("trialing"),
    /** Usage periods are whole months counted from this moment. */
    periodAnchor: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Most the owner allows us to charge for top-ups in one period, in cents. 0 means no top-ups. */
    topUpCapCents: integer().notNull().default(0),
    stripeCustomerId: text(),
    stripeSubscriptionId: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [check("top_up_cap_not_negative", sql`${t.topUpCapCents} >= 0`)],
);

/** Append-only record of metered use that isn't derivable elsewhere (contacts). */
export const usageEvent = pgTable(
  "usage_event",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: usageKindEnum().notNull(),
    quantity: integer().notNull(),
    /** What used it, e.g. a campaign id. */
    reference: text(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.workspaceId, t.kind, t.occurredAt), check("usage_quantity_positive", sql`${t.quantity} > 0`)],
);

/** A pack of extra emails or contacts the owner bought. Only paid packs count. */
export const topUp = pgTable(
  "top_up",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: usageKindEnum().notNull(),
    quantity: integer().notNull(),
    priceCents: integer().notNull(),
    /** Start of the usage period the pack belongs to; it expires with that period. */
    periodStart: timestamp({ withTimezone: true }).notNull(),
    purchasedById: text()
      .notNull()
      .references(() => user.id),
    status: topUpStatusEnum().notNull().default("pending_payment"),
    stripePaymentIntentId: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.workspaceId, t.periodStart),
    check("top_up_quantity_positive", sql`${t.quantity} > 0`),
    check("top_up_price_not_negative", sql`${t.priceCents} >= 0`),
  ],
);
