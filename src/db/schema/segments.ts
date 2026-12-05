// The Strategist's buyer segments (plan stage 2: "proposes buyer segments
// with fit scores"). Proposed from a business profile; a campaign can target
// one, and the Writer uses its pains, triggers, proof and angle. The filters
// are what the Prospector will search the Inbound Labs API with (D8).
import { index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { researchRun } from "./research";

export type SegmentFilters = {
  industries: string[];
  /** People who sign. */
  buyerTitles: string[];
  /** People who feel the problem daily. */
  championTitles: string[];
  companySizes: string[];
  regions: string[];
};

export type SegmentInsight = {
  pains: string[];
  /** Observable events that make the problem urgent now. */
  triggers: string[];
  /** Who not to contact. */
  disqualifiers: string[];
  /** Offers, prices or proof from the profile that speak to this segment. */
  proofToUse: string[];
};

/** How aware the buyer is of the problem and of solutions (reply and follow-up playbook, 9). */
export const AWARENESS = ["unaware", "problem_aware", "solution_aware", "product_aware", "most_aware"] as const;
export type Awareness = (typeof AWARENESS)[number];

export type FitBreakdown = { problemFit: number; proof: number; reachability: number; abilityToPay: number };

export const segment = pgTable(
  "segment",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** The research run whose profile this segment was proposed from. */
    researchRunId: uuid()
      .notNull()
      .references(() => researchRun.id, { onDelete: "cascade" }),
    name: text().notNull(),
    /** Who they are, in one or two sentences. */
    description: text().notNull(),
    /** Why they'd buy, tied to the profile. */
    why: text().notNull(),
    /** The opening angle the Writer leads with. */
    angle: text().notNull(),
    /** 0 to 100, the sum of the breakdown. */
    fitScore: integer().notNull(),
    fit: jsonb().$type<FitBreakdown>().notNull(),
    insight: jsonb().$type<SegmentInsight>().notNull(),
    language: text().notNull().default("English"),
    awareness: text().$type<Awareness>().notNull().default("problem_aware"),
    filters: jsonb().$type<SegmentFilters>().notNull(),
    rank: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.workspaceId, t.researchRunId, t.rank)],
);
