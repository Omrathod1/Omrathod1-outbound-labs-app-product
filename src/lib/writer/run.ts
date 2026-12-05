// Writer runs: request, submit, collect. The web app only queues a
// write_batch; the worker submits it to the Batches API and collects the
// results into draft emails. When a campaign has drafts and no batch still
// running, it goes to the owner for approval. Nothing here can send.
import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { campaign, emailMessage, lead, researchRun, writeBatch } from "@/db/schema";
import { costStatus, getUsage } from "@/lib/billing/usage";
import { LedgerError, submitForApproval } from "@/lib/campaigns/ledger";
import { trackAgentStep, type EventDb } from "@/lib/events/track";
import { readStoredProfile } from "@/lib/research/profile";
import { costMicros, WRITER_MODEL, type WriterBatchClient } from "./batch-client";
import { getSegment } from "@/lib/strategist/run";
import { LANGUAGES, MAX_STEPS, buildLeadMessage, buildSystem, checkSequence, parseSequence, threadSubjects } from "./prompt";

export class WriterError extends Error {}

/** Leads per provider batch. Big imports become several batches. */
export const LEADS_PER_BATCH = 5_000;

export async function requestWriting(
  db: EventDb,
  input: { workspaceId: string; campaignId: string; userId: string | null; language: string; steps: number; segmentId?: string | null },
) {
  if (!(LANGUAGES as readonly string[]).includes(input.language)) throw new WriterError("Pick a language from the list.");
  if (!Number.isInteger(input.steps) || input.steps < 1 || input.steps > MAX_STEPS) {
    throw new WriterError(`Pick between 1 and ${MAX_STEPS} emails per lead.`);
  }
  const [c] = await db
    .select()
    .from(campaign)
    .where(and(eq(campaign.id, input.campaignId), eq(campaign.workspaceId, input.workspaceId)));
  if (!c) throw new WriterError("We couldn't find that campaign in this workspace.");
  if (c.status !== "draft") throw new WriterError("Emails can only be written while the campaign is a draft.");

  const [profileRun] = await db
    .select({ id: researchRun.id, profile: researchRun.profile })
    .from(researchRun)
    .where(and(eq(researchRun.workspaceId, input.workspaceId), eq(researchRun.status, "succeeded")))
    .orderBy(sql`${researchRun.finishedAt} desc`)
    .limit(1);
  if (!profileRun || !readStoredProfile(profileRun.profile)) {
    throw new WriterError("The Writer needs your business profile first. Run the Researcher, then come back.");
  }

  const [busy] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(writeBatch)
    .where(and(eq(writeBatch.campaignId, c.id), inArray(writeBatch.status, ["queued", "held", "submitted"])));
  if (busy.n > 0) throw new WriterError("Emails for this campaign are already being written.");

  const leads = await unwrittenLeads(db, c.id);
  if (leads.length === 0) throw new WriterError("Every lead in this campaign already has emails.");

  if (input.segmentId && !(await getSegment(db, input.workspaceId, input.segmentId))) {
    throw new WriterError("That segment isn't in this workspace. Reload the page and pick again.");
  }
  await db
    .update(campaign)
    .set({ language: input.language, sequenceSteps: input.steps, segmentId: input.segmentId ?? null })
    .where(eq(campaign.id, c.id));
  const rows = [];
  for (let i = 0; i < leads.length; i += LEADS_PER_BATCH) {
    rows.push({
      workspaceId: input.workspaceId,
      campaignId: c.id,
      researchRunId: profileRun.id,
      requestedById: input.userId,
      leadCount: Math.min(LEADS_PER_BATCH, leads.length - i),
    });
  }
  return db.insert(writeBatch).values(rows).returning({ id: writeBatch.id });
}

/** Leads still in the campaign that have no emails yet. */
async function unwrittenLeads(db: EventDb, campaignId: string) {
  return db
    .select({ id: lead.id, firstName: lead.firstName, lastName: lead.lastName, company: lead.company, title: lead.title })
    .from(lead)
    .where(
      and(
        eq(lead.campaignId, campaignId),
        isNull(lead.removedAt),
        notExists(db.select({ one: sql`1` }).from(emailMessage).where(eq(emailMessage.leadId, lead.id))),
      ),
    )
    .orderBy(lead.createdAt, lead.id);
}

/** Submit queued batches. Over-budget workspaces are held for staff to release (our cost guard). */
export async function submitQueued(db: EventDb, client: WriterBatchClient) {
  const queued = await db.select().from(writeBatch).where(eq(writeBatch.status, "queued")).orderBy(writeBatch.createdAt).limit(5);
  let submitted = 0;
  for (const b of queued) {
    // One batch per campaign at a time, so two batches never write the same leads.
    const [inFlight] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(writeBatch)
      .where(and(eq(writeBatch.campaignId, b.campaignId), eq(writeBatch.status, "submitted")));
    if (inFlight.n > 0) continue;
    if (!b.released) {
      const usage = await getUsage(db, b.workspaceId);
      const cost = await costStatus(db, usage, b.workspaceId);
      if (cost.over) {
        await db
          .update(writeBatch)
          .set({ status: "held", note: "Held for a quick check on our side. It starts once it's released." })
          .where(eq(writeBatch.id, b.id));
        await trackAgentStep(db, {
          workspaceId: b.workspaceId,
          runId: `write_${b.id}`,
          campaignId: b.campaignId,
          agent: "writer",
          step: "cost.guard",
          status: "skipped",
          metadata: { costMicros: cost.costMicros, budgetMicros: cost.budgetMicros },
        });
        continue;
      }
    }

    const [c] = await db.select().from(campaign).where(eq(campaign.id, b.campaignId));
    const [run] = await db.select({ profile: researchRun.profile }).from(researchRun).where(eq(researchRun.id, b.researchRunId));
    const profile = run ? readStoredProfile(run.profile) : null;
    const leads = (await unwrittenLeads(db, b.campaignId)).slice(0, b.leadCount);
    if (!c || !profile || leads.length === 0) {
      await db
        .update(writeBatch)
        .set({ status: "failed", note: "Nothing left to write for this batch.", endedAt: sql`now()` })
        .where(eq(writeBatch.id, b.id));
      continue;
    }

    const seg = c.segmentId ? await getSegment(db, b.workspaceId, c.segmentId) : null;
    const system = buildSystem(profile, { language: c.language, steps: c.sequenceSteps, followUpWaits: c.followUpWaits }, seg);
    const started = Date.now();
    try {
      const providerBatchId = await client.submit(leads.map((l) => ({ customId: l.id, system, user: buildLeadMessage(l) })));
      await db
        .update(writeBatch)
        .set({ status: "submitted", providerBatchId, leadCount: leads.length, submittedAt: sql`now()` })
        .where(eq(writeBatch.id, b.id));
      await trackAgentStep(db, {
        workspaceId: b.workspaceId,
        runId: `write_${b.id}`,
        campaignId: b.campaignId,
        agent: "writer",
        step: "batch.submit",
        status: "succeeded",
        durationMs: Date.now() - started,
        count: leads.length,
        metadata: { model: WRITER_MODEL, language: c.language, steps: c.sequenceSteps, segmentId: c.segmentId },
      });
      submitted++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db
        .update(writeBatch)
        .set({ status: "failed", note: "We couldn't start writing because the AI service refused the request. Try again.", endedAt: sql`now()` })
        .where(eq(writeBatch.id, b.id));
      await trackAgentStep(db, {
        workspaceId: b.workspaceId,
        runId: `write_${b.id}`,
        campaignId: b.campaignId,
        agent: "writer",
        step: "batch.submit",
        status: "failed",
        durationMs: Date.now() - started,
        error: message.slice(0, 2000),
      });
    }
  }
  return submitted;
}

/** Collect finished batches into draft emails, then send the campaign for approval when nothing's left running. */
export async function collectFinished(db: EventDb, client: WriterBatchClient) {
  const running = await db.select().from(writeBatch).where(eq(writeBatch.status, "submitted")).orderBy(writeBatch.submittedAt).limit(20);
  let collected = 0;
  for (const b of running) {
    if (!b.providerBatchId || !(await client.isDone(b.providerBatchId))) continue;
    const started = Date.now();
    const [c] = await db.select().from(campaign).where(eq(campaign.id, b.campaignId));
    if (!c) continue;

    let written = 0;
    let failed = 0;
    let cost = 0;
    const reasons = new Map<string, number>();
    const fail = (reason: string) => {
      failed++;
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    };
    for await (const r of client.results(b.providerBatchId)) {
      if (r.usage) cost += costMicros(r.usage);
      if (!r.ok) {
        fail(r.reason);
        continue;
      }
      const parsed = parseSequence(r.text);
      const seq = parsed ? threadSubjects(parsed) : null;
      const problems = seq ? checkSequence(seq, c.sequenceSteps) : ["the answer wasn't valid"];
      if (!seq || problems.length) {
        fail(`Didn't pass our checks: ${problems[0]}.`);
        continue;
      }
      // Only write for leads that are still in the campaign and still have no emails.
      const inserted = await db.transaction(async (tx) => {
        const [l] = await tx
          .select({ id: lead.id })
          .from(lead)
          .where(and(eq(lead.id, r.customId), eq(lead.campaignId, c.id), isNull(lead.removedAt)))
          .for("update");
        if (!l) return false;
        const [existing] = await tx.select({ id: emailMessage.id }).from(emailMessage).where(eq(emailMessage.leadId, l.id)).limit(1);
        if (existing) return false;
        await tx.insert(emailMessage).values(
          seq.emails.map((e, i) => ({
            workspaceId: c.workspaceId,
            campaignId: c.id,
            leadId: l.id,
            sequenceStep: i + 1,
            subject: e.subject.trim(),
            body: e.body.trim(),
          })),
        );
        return true;
      });
      if (inserted) written++;
    }

    const topReason = [...reasons.entries()].sort((a, z) => z[1] - a[1])[0]?.[0];
    await db
      .update(writeBatch)
      .set({
        status: "ended",
        written,
        failed,
        costMicros: cost,
        endedAt: sql`now()`,
        note: failed ? `${failed} ${failed === 1 ? "lead" : "leads"} couldn't be written. Most common reason: ${topReason}` : null,
      })
      .where(eq(writeBatch.id, b.id));
    await trackAgentStep(db, {
      workspaceId: b.workspaceId,
      runId: `write_${b.id}`,
      campaignId: b.campaignId,
      agent: "writer",
      step: "emails.write",
      status: written === 0 && failed > 0 ? "failed" : "succeeded",
      durationMs: Date.now() - started,
      count: written,
      costMicros: cost,
      error: failed ? `${failed} of ${written + failed} leads couldn't be written.` : undefined,
      metadata: { model: WRITER_MODEL, failed },
    });
    collected++;
    await sendForApprovalIfDone(db, c.workspaceId, c.id);
  }
  return collected;
}

async function sendForApprovalIfDone(db: EventDb, workspaceId: string, campaignId: string) {
  const [busy] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(writeBatch)
    .where(and(eq(writeBatch.campaignId, campaignId), inArray(writeBatch.status, ["queued", "held", "submitted"])));
  if (busy.n > 0) return;
  try {
    await submitForApproval(db, { workspaceId, campaignId });
  } catch (err) {
    // No drafts (everything failed) or the campaign moved on: leave it as it is.
    if (!(err instanceof LedgerError)) throw err;
  }
}

export async function processWriterQueue(db: EventDb, client: WriterBatchClient) {
  const collected = await collectFinished(db, client);
  const submitted = await submitQueued(db, client);
  return { submitted, collected };
}

/** Staff let a held batch run despite the cost budget. */
export async function releaseHeldBatch(db: EventDb, batchId: string) {
  const rows = await db
    .update(writeBatch)
    .set({ status: "queued", released: true, note: null })
    .where(and(eq(writeBatch.id, batchId), eq(writeBatch.status, "held")))
    .returning({ id: writeBatch.id });
  if (rows.length === 0) throw new WriterError("That batch isn't held.");
}

export async function writerStatus(db: EventDb, workspaceId: string, campaignId: string) {
  return db
    .select()
    .from(writeBatch)
    .where(and(eq(writeBatch.workspaceId, workspaceId), eq(writeBatch.campaignId, campaignId)))
    .orderBy(sql`${writeBatch.createdAt} desc`)
    .limit(10);
}
