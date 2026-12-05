// P9: lead lists imported from CSV. One row per upload, with an outcome
// for every row that wasn't imported, so nothing goes missing silently.
import { integer, jsonb, pgTable, text, timestamp, uuid, index } from "drizzle-orm/pg-core";
import { organization, user } from "./auth";
import { campaign } from "./campaigns";

export type SkippedRow = { row: number; email: string | null; reason: string };

export const leadImport = pgTable(
  "lead_import",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    campaignId: uuid()
      .notNull()
      .references(() => campaign.id, { onDelete: "cascade" }),
    importedById: text().references(() => user.id, { onDelete: "set null" }),
    fileName: text().notNull(),
    totalRows: integer().notNull(),
    importedRows: integer().notNull(),
    /** Every row that wasn't imported, with the reason. Row 1 is the first row after the header. */
    skipped: jsonb().$type<SkippedRow[]>().notNull().default([]),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.workspaceId, t.createdAt)],
);
