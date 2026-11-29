// Researcher runs: request, claim, run. The web app only inserts queued rows;
// the worker claims them one at a time and does the slow part.
import { and, desc, eq, sql } from "drizzle-orm";
import { researchRun, type ResearchInput } from "@/db/schema";
import { withAgentStep, type EventDb } from "@/lib/events/track";
import { FetchError, normaliseUrl, readSite, type Page } from "./fetch-site";
import { keepTraceableClaims, type BusinessProfile } from "./profile";
import { StrategistError, type SegmentStrategist } from "@/lib/strategist/propose";
import { proposeSegments } from "@/lib/strategist/run";
import { ProfileError, type ProfileWriter } from "./writer";

export class ResearchInputError extends Error {}

const MAX_ATTEMPTS = 3;
/** Research costs us about 10 to 30 cents a run; this stops repeat runs from adding up. */
export const MAX_RUNS_PER_DAY = 5;
/** A run still "running" after this long lost its worker (restart, crash). */
const STALE_AFTER_MINUTES = 10;

export type ResearchRequest =
  | { kind: "url"; url: string }
  | { kind: "answers"; sells: string; buyers: string; regions: string };

function cleanAnswer(value: string, label: string) {
  const v = value.trim().replace(/\s+/g, " ");
  if (v.length < 2) throw new ResearchInputError(`Answer "${label}" in a few words.`);
  if (v.length > 500) throw new ResearchInputError(`Keep "${label}" under 500 characters.`);
  return v;
}

export function validateResearchInput(req: ResearchRequest): ResearchInput {
  if (req.kind === "url") {
    try {
      return { kind: "url", url: normaliseUrl(req.url).toString() };
    } catch (err) {
      throw new ResearchInputError(err instanceof Error ? err.message : "Check the web address.");
    }
  }
  return {
    kind: "answers",
    sells: cleanAnswer(req.sells, "What do you sell?"),
    buyers: cleanAnswer(req.buyers, "Who buys it?"),
    regions: cleanAnswer(req.regions, "Where are your customers?"),
  };
}

export async function requestResearch(
  db: EventDb,
  { workspaceId, userId, request }: { workspaceId: string; userId: string | null; request: ResearchRequest },
) {
  const input = validateResearchInput(request);
  const [today] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(researchRun)
    .where(and(eq(researchRun.workspaceId, workspaceId), sql`${researchRun.createdAt} > now() - interval '1 day'`));
  if (today.n >= MAX_RUNS_PER_DAY) {
    throw new ResearchInputError(`You've started ${MAX_RUNS_PER_DAY} research runs in the last day. Try again tomorrow.`);
  }
  const [row] = await db
    .insert(researchRun)
    .values({ workspaceId, requestedById: userId, input })
    .returning({ id: researchRun.id });
  return row.id;
}

/** Put runs whose worker vanished back in the queue, or fail them after 3 tries. */
export async function recoverStaleResearch(db: EventDb) {
  const stale = sql`${researchRun.status} = 'running' and ${researchRun.startedAt} < now() - make_interval(mins => ${STALE_AFTER_MINUTES})`;
  await db
    .update(researchRun)
    .set({ status: "failed", finishedAt: sql`now()`, error: "Research stopped part way 3 times. Start it again." })
    .where(and(stale, sql`${researchRun.attempts} >= ${MAX_ATTEMPTS}`));
  await db.update(researchRun).set({ status: "queued" }).where(and(stale, sql`${researchRun.attempts} < ${MAX_ATTEMPTS}`));
}

/** Claim the oldest queued run. Safe with several workers (SKIP LOCKED). */
export async function claimNextResearch(db: EventDb) {
  const [row] = await db
    .update(researchRun)
    .set({ status: "running", startedAt: sql`now()`, attempts: sql`${researchRun.attempts} + 1`, error: null })
    .where(
      eq(
        researchRun.id,
        sql`(select id from research_run where status = 'queued' order by created_at limit 1 for update skip locked)`,
      ),
    )
    .returning();
  return row ?? null;
}

export type ResearchDeps = {
  writer: ProfileWriter;
  readSite?: (url: string) => Promise<Page[]>;
  /** Proposes segments once the profile is saved. A failure here doesn't fail the research. */
  strategist?: SegmentStrategist;
};

type Run = typeof researchRun.$inferSelect;

function claimCount(p: BusinessProfile) {
  return p.offers.length + p.pricing.length + p.proof.length + p.differentiators.length;
}

/** Run one claimed research request to the end. Never throws for expected failures. */
export async function runResearch(db: EventDb, deps: ResearchDeps, run: Run): Promise<"succeeded" | "failed"> {
  const ctx = { workspaceId: run.workspaceId, runId: `research_${run.id}`, agent: "researcher" as const };
  const read = deps.readSite ?? ((url: string) => readSite(url));
  try {
    const pages =
      run.input.kind === "url"
        ? await withAgentStep(db, { ...ctx, step: "site.read", metadata: { host: new URL(run.input.url).hostname } }, async () => {
            const value = await read(run.input.kind === "url" ? run.input.url : "");
            return { value, count: value.length };
          })
        : [];

    const built = await withAgentStep(db, { ...ctx, step: "profile.build", metadata: { path: run.input.kind } }, async () => {
      const result = await deps.writer.write({ input: run.input, pages });
      const traced = keepTraceableClaims(result.profile, { pages: pages.map((p) => p.url), answers: run.input.kind === "answers" });
      return {
        value: { ...traced, model: result.model },
        count: claimCount(traced.profile),
        costMicros: result.costMicros,
      };
    });

    await db
      .update(researchRun)
      .set({
        status: "succeeded",
        profile: built.profile,
        sources: pages.map((p) => ({ url: p.url, chars: p.text.length })),
        finishedAt: sql`now()`,
        error: null,
      })
      .where(eq(researchRun.id, run.id));
    if (deps.strategist) {
      await proposeSegments(db, deps.strategist, run, built.profile).catch((err: unknown) => {
        if (!(err instanceof StrategistError)) console.error("[research] segments failed", err);
      });
    }
    return "succeeded";
  } catch (err) {
    const message =
      err instanceof FetchError || err instanceof ProfileError
        ? err.message
        : "Research failed because of a problem on our side. Try again.";
    if (!(err instanceof FetchError || err instanceof ProfileError)) console.error("[research] unexpected failure", err);
    await db
      .update(researchRun)
      .set({ status: "failed", error: message, finishedAt: sql`now()` })
      .where(eq(researchRun.id, run.id));
    return "failed";
  }
}

/** Work through the queue until it's empty or `limit` runs are done. */
export async function processResearchQueue(db: EventDb, deps: ResearchDeps, limit = 5) {
  await recoverStaleResearch(db);
  let done = 0;
  for (; done < limit; done++) {
    const run = await claimNextResearch(db);
    if (!run) break;
    await runResearch(db, deps, run);
  }
  return done;
}

export async function getResearchRun(db: EventDb, workspaceId: string, id: string) {
  const [row] = await db
    .select()
    .from(researchRun)
    .where(and(eq(researchRun.workspaceId, workspaceId), eq(researchRun.id, id)));
  return row ?? null;
}

export async function listResearchRuns(db: EventDb, workspaceId: string, limit = 10) {
  return db
    .select()
    .from(researchRun)
    .where(eq(researchRun.workspaceId, workspaceId))
    .orderBy(desc(researchRun.createdAt))
    .limit(limit);
}

/** Where a queued run stands: runs ahead of it in the whole queue, and how long it has waited. */
export async function queuePosition(db: EventDb, run: Pick<Run, "id" | "createdAt">) {
  const [row] = await db
    .select({
      ahead: sql<number>`(select count(*)::int from research_run where status = 'queued' and created_at < ${run.createdAt.toISOString()})`,
      waitedSeconds: sql<number>`extract(epoch from now() - ${researchRun.createdAt})::int`,
    })
    .from(researchRun)
    .where(eq(researchRun.id, run.id));
  return row ?? { ahead: 0, waitedSeconds: 0 };
}
