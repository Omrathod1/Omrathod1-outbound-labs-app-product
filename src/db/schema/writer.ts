// The Writer: one row per batch of leads sent to the model. Each lead gets
// a full, personal email sequence (decided 2026-11-29: a full email per
// lead on a mid-priced model). Batches go through the Message Batches API at
// half price; results usually arrive within an hour, which fits because
// every email waits for approval anyway.
import { boolean, index, integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organization, user } from "./auth";
import { campaign } from "./campaigns";
import { researchRun } from "./research";

export const WRITE_BATCH_STATUSES = ["queued", "held", "submitted", "ended", "failed"] as const;
export type WriteBatchStatus = (typeof WRITE_BATCH_STATUSES)[number];
export const writeBatchStatusEnum = pgEnum("write_batch_status", WRITE_BATCH_STATUSES);

export const writeBatch = pgTable(
  "write_batch",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    campaignId: uuid()
      .notNull()
      .references(() => campaign.id, { onDelete: "cascade" }),
    /** The business profile the emails are written from. */
    researchRunId: uuid()
      .notNull()
      .references(() => researchRun.id),
    requestedById: text().references(() => user.id, { onDelete: "set null" }),
    status: writeBatchStatusEnum().notNull().default("queued"),
    /** Why it's held or failed, in plain words. */
    note: text(),
    /** Staff let it run even though the workspace is over its cost budget. */
    released: boolean().notNull().default(false),
    providerBatchId: text(),
    leadCount: integer().notNull().default(0),
    written: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    costMicros: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp({ withTimezone: true }),
    endedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.campaignId, t.createdAt), index().on(t.status)],
);
