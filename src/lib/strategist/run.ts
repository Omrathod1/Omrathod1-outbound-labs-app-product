import { and, desc, eq } from "drizzle-orm";
import { researchRun, segment } from "@/db/schema";
import { withAgentStep, type EventDb } from "@/lib/events/track";
import type { BusinessProfile } from "@/lib/research/profile";
import { tidyProposal, type SegmentStrategist } from "./propose";

/** Propose and store segments for a finished research run. Records a strategist step either way. */
export async function proposeSegments(
  db: EventDb,
  strategist: SegmentStrategist,
  run: { id: string; workspaceId: string },
  profile: BusinessProfile,
) {
  return withAgentStep(
    db,
    { workspaceId: run.workspaceId, runId: `research_${run.id}`, agent: "strategist", step: "segments.propose" },
    async () => {
      const { proposal, costMicros } = await strategist.propose(profile);
      const segments = tidyProposal(proposal);
      if (segments.length) {
        await db.insert(segment).values(
          segments.map((s, i) => ({
            workspaceId: run.workspaceId,
            researchRunId: run.id,
            name: s.name,
            description: s.description,
            why: s.why,
            angle: s.angle,
            fitScore: s.fitScore,
            fit: s.fit,
            insight: { pains: s.pains, triggers: s.triggers, disqualifiers: s.disqualifiers, proofToUse: s.proofToUse },
            language: s.language,
            awareness: s.awareness,
            filters: s.filters,
            rank: i + 1,
          })),
        );
      }
      return { value: segments.length, count: segments.length, costMicros };
    },
  );
}

/** Segments from the workspace's latest successful research, best fit first. */
export async function currentSegments(db: EventDb, workspaceId: string) {
  const [latest] = await db
    .select({ id: researchRun.id })
    .from(researchRun)
    .where(and(eq(researchRun.workspaceId, workspaceId), eq(researchRun.status, "succeeded")))
    .orderBy(desc(researchRun.finishedAt))
    .limit(1);
  if (!latest) return [];
  return segmentsForRun(db, workspaceId, latest.id);
}

export async function segmentsForRun(db: EventDb, workspaceId: string, researchRunId: string) {
  return db
    .select()
    .from(segment)
    .where(and(eq(segment.workspaceId, workspaceId), eq(segment.researchRunId, researchRunId)))
    .orderBy(segment.rank);
}

export async function getSegment(db: EventDb, workspaceId: string, id: string) {
  const [row] = await db.select().from(segment).where(and(eq(segment.workspaceId, workspaceId), eq(segment.id, id)));
  return row ?? null;
}
