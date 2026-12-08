// The Closer (P8): replies from leads, what the Closer made of them, and the
// replies it drafts back. Built to docs/plan/reply-followup-playbook.md,
// sections 2 to 6.
//
// The approval rule holds for replies too: a reply_message can't be approved,
// queued or sent without an approval record from the same campaign. A person
// approves one reply at a time, or an owner opts a campaign into auto-replies
// (D16), which writes one approval record that every auto-sent reply points to.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth";
import { approval, campaign, lead } from "./campaigns";

/** Playbook section 4. */
export const REPLY_CLASSES = [
  "interested",
  "question",
  "objection",
  "not_now",
  "wrong_person",
  "referral",
  "unsubscribe",
  "out_of_office",
  "bounce",
  "auto_reply",
  "complaint",
  "other",
] as const;
export type ReplyClass = (typeof REPLY_CLASSES)[number];

export const REPLY_TOPICS = ["pricing", "pricing_negotiation", "legal", "security", "contract", "competitor", "timing", "bot_question", "other"] as const;
export type ReplyTopic = (typeof REPLY_TOPICS)[number];

export type Tone = {
  length: "terse" | "normal" | "detailed";
  formality: "casual" | "neutral" | "formal";
  energy: "flat" | "warm" | "high";
  stance: "friendly" | "direct" | "sceptical" | "busy";
};

export type ReplyEntities = {
  proposedTimes: string[];
  /** ISO date the lead is back or wants to hear again, if they said. */
  returnDate: string | null;
  referredPerson: { name: string | null; email: string | null; title: string | null } | null;
};

/**
 * Inbound status:
 * - new: stored, the lead's sequence is already stopped, not yet classified
 * - needs_human: a person has to look (low confidence, human-only topic, complaint, or no auto-send)
 * - handled: nothing more to do (reply sent or not needed)
 */
export const INBOUND_STATUSES = ["new", "needs_human", "handled"] as const;
export type InboundStatus = (typeof INBOUND_STATUSES)[number];

export const inboundMessage = pgTable(
  "inbound_message",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    campaignId: uuid().references(() => campaign.id, { onDelete: "cascade" }),
    leadId: uuid().references(() => lead.id, { onDelete: "cascade" }),
    fromEmail: text().notNull(),
    subject: text().notNull().default(""),
    body: text().notNull(),
    /** The mailbox provider's id for this message. Unique per workspace, so a redelivery is ignored. */
    providerMessageId: text().notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull(),
    status: text().$type<InboundStatus>().notNull().default("new"),
    replyClass: text().$type<ReplyClass>(),
    confidence: doublePrecision(),
    /** One sentence quoting the evidence, shown to the reviewer. */
    reason: text(),
    topics: text().array().$type<ReplyTopic[]>().notNull().default(sql`'{}'::text[]`),
    tone: jsonb().$type<Tone>(),
    entities: jsonb().$type<ReplyEntities>(),
    /** Set when a person reclassifies. Kept for evals and few-shot examples in this workspace only. */
    correctedClass: text().$type<ReplyClass>(),
    correctedById: text().references(() => user.id, { onDelete: "set null" }),
    /** Why a person needs to look, in plain words. */
    humanReason: text(),
    classifiedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.workspaceId, t.providerMessageId),
    index().on(t.workspaceId, t.status, t.receivedAt),
    index().on(t.leadId),
  ],
);

export const REPLY_STATUSES = ["draft", "approved", "queued", "sent", "failed", "discarded"] as const;
export type ReplyStatus = (typeof REPLY_STATUSES)[number];

export const REPLY_KINDS = ["answer", "nudge", "revival"] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];

/** A reply we send back to a lead: an answer to their message, or a nudge on a quiet thread. */
export const replyMessage = pgTable(
  "reply_message",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    campaignId: uuid()
      .notNull()
      .references(() => campaign.id, { onDelete: "cascade" }),
    leadId: uuid()
      .notNull()
      .references(() => lead.id, { onDelete: "cascade" }),
    /** The lead's message this answers. For a nudge, their last message. */
    inboundId: uuid()
      .notNull()
      .references(() => inboundMessage.id, { onDelete: "cascade" }),
    kind: text().$type<ReplyKind>().notNull().default("answer"),
    /** 1 to 4 for nudges on a quiet thread, 5 for the one revival. */
    nudgeStep: integer(),
    subject: text().notNull(),
    body: text().notNull(),
    status: text().$type<ReplyStatus>().notNull().default("draft"),
    /** The facts the draft says it used, checked against what it was given. */
    factsUsed: text().array().notNull().default(sql`'{}'::text[]`),
    /** Playbook checks that failed, if any. A draft with problems never auto-sends. */
    problems: text().array().notNull().default(sql`'{}'::text[]`),
    autoSent: boolean().notNull().default(false),
    approvalId: uuid(),
    approvedById: text().references(() => user.id, { onDelete: "set null" }),
    /** Earliest time the Sender may send it, for nudges and check-back notes. */
    sendAfter: timestamp({ withTimezone: true }),
    queuedAt: timestamp({ withTimezone: true }),
    sentAt: timestamp({ withTimezone: true }),
    providerMessageId: text(),
    sendError: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.workspaceId, t.status),
    index().on(t.leadId),
    foreignKey({
      name: "reply_message_approval_same_campaign_fk",
      columns: [t.approvalId, t.campaignId],
      foreignColumns: [approval.id, approval.campaignId],
    }),
    check("reply_message_send_requires_approval", sql`${t.status} not in ('approved', 'queued', 'sent') or ${t.approvalId} is not null`),
  ],
);

/** Addresses a workspace never emails again: unsubscribes, complaints and bounces. */
export const suppression = pgTable(
  "suppression",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    email: text().notNull(),
    reason: text().$type<"unsubscribe" | "complaint" | "bounce">().notNull(),
    inboundId: uuid().references(() => inboundMessage.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.workspaceId, t.email)],
);

export const TASK_KINDS = ["check_back", "referral", "complaint", "review"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/** Things the Closer leaves for a person: a check-back date, a referral to add, a complaint. */
export const replyTask = pgTable(
  "reply_task",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    leadId: uuid().references(() => lead.id, { onDelete: "cascade" }),
    inboundId: uuid().references(() => inboundMessage.id, { onDelete: "cascade" }),
    kind: text().$type<TaskKind>().notNull(),
    note: text().notNull(),
    dueAt: timestamp({ withTimezone: true }),
    doneAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.workspaceId, t.doneAt)],
);

/** Per-workspace Closer settings. */
export const closerSettings = pgTable("closer_settings", {
  workspaceId: text()
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** A booking page the Closer may offer when someone wants to talk. The only link a reply may carry. */
  bookingUrl: text(),
  /** Stop every lead at a company once anyone there replies. */
  stopWholeDomain: boolean().notNull().default(true),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
