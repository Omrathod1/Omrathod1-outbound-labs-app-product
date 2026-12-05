// P1: the Researcher. One row per research request. A request starts from a
// website address or, for businesses without one, 3 answers. The worker
// claims queued rows, reads the site, and stores the business profile with
// the pages it came from.
import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organization, user } from "./auth";

export const RESEARCH_STATUSES = ["queued", "running", "succeeded", "failed"] as const;
export type ResearchStatus = (typeof RESEARCH_STATUSES)[number];
export const researchStatusEnum = pgEnum("research_status", RESEARCH_STATUSES);

export type ResearchInput =
  | { kind: "url"; url: string }
  | { kind: "answers"; sells: string; buyers: string; regions: string };

export type ResearchSource = { url: string; chars: number };

export const researchRun = pgTable(
  "research_run",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    requestedById: text().references(() => user.id, { onDelete: "set null" }),
    status: researchStatusEnum().notNull().default("queued"),
    input: jsonb().$type<ResearchInput>().notNull(),
    /** The business profile, shaped by BusinessProfile in src/lib/research/profile.ts. */
    profile: jsonb().$type<Record<string, unknown>>(),
    /** Pages that were read, in order. Empty for the 3-question path. */
    sources: jsonb().$type<ResearchSource[]>().notNull().default([]),
    /** What broke, in words a customer can act on. */
    error: text(),
    attempts: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.workspaceId, t.createdAt), index().on(t.status, t.createdAt)],
);
