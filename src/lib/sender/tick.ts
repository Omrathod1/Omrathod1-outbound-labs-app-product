// One run of the Sender. The worker calls this every minute. It only ever
// sends emails the approval ledger has queued, so nothing can go out that a
// person didn't approve.
import { and, eq, inArray } from "drizzle-orm";
import { campaign, emailMessage, lead } from "@/db/schema";
import { markEmailFailed, markEmailSent, queueApprovedEmails } from "@/lib/campaigns/ledger";
import { getUsage } from "@/lib/billing/usage";
import { trackAgentStep, type EventDb } from "@/lib/events/track";
import type { Mailer } from "@/lib/mail/mailer";
import { sendApprovedReplies, workspacesWithReplies } from "@/lib/closer/run";

export type TickResult = { campaigns: number; sent: number; failed: number; overPlan: string[]; replies?: number };

/** Most emails one tick sends per campaign, so one campaign can't hog a minute. */
const PER_CAMPAIGN_BATCH = 20;

export async function runSenderTick(db: EventDb, mailer: Mailer | null, runId: string): Promise<TickResult> {
  const result: TickResult = { campaigns: 0, sent: 0, failed: 0, overPlan: [] };
  // No mailboxes connected yet: approved emails stay approved and wait.
  if (!mailer) return result;

  const active = await db
    .selectDistinct({ id: campaign.id, workspaceId: campaign.workspaceId })
    .from(campaign)
    .innerJoin(emailMessage, eq(emailMessage.campaignId, campaign.id))
    .where(and(eq(campaign.status, "approved"), eq(emailMessage.status, "approved")));

  const remaining = new Map<string, number>();
  for (const c of active) {
    if (!remaining.has(c.workspaceId)) {
      // The lower of today's mailbox limit and what's left on the plan (U3).
      // At the plan limit sending stops and waits for the owner; nothing is charged.
      const [today, usage] = await Promise.all([mailer.remainingToday(c.workspaceId), getUsage(db, c.workspaceId)]);
      if (usage.email.remaining === 0) result.overPlan.push(c.workspaceId);
      remaining.set(c.workspaceId, Math.min(today, usage.email.remaining));
    }
    const budget = Math.min(remaining.get(c.workspaceId)!, PER_CAMPAIGN_BATCH);
    if (budget <= 0) continue;

    const queued = await queueApprovedEmails(db, { workspaceId: c.workspaceId, campaignId: c.id, limit: budget });
    if (queued.length === 0) continue;
    result.campaigns++;

    const recipients = await db
      .select({ id: lead.id, email: lead.email })
      .from(lead)
      .where(inArray(lead.id, queued.map((q) => q.leadId)));
    const emailOf = new Map(recipients.map((r) => [r.id, r.email]));
    // Follow-ups reply to the lead's first email so they thread in the inbox.
    const firsts = await db
      .select({ leadId: emailMessage.leadId, providerMessageId: emailMessage.providerMessageId })
      .from(emailMessage)
      .where(and(inArray(emailMessage.leadId, queued.map((q) => q.leadId)), eq(emailMessage.sequenceStep, 1), eq(emailMessage.status, "sent")));
    const firstOf = new Map(firsts.map((f) => [f.leadId, f.providerMessageId ?? undefined]));

    let sent = 0;
    let failed = 0;
    const started = Date.now();
    for (const e of queued) {
      const outcome = await mailer
        .send({
          emailId: e.id,
          workspaceId: c.workspaceId,
          to: emailOf.get(e.leadId)!,
          subject: e.subject,
          body: e.body,
          inReplyTo: e.sequenceStep > 1 ? firstOf.get(e.leadId) : undefined,
        })
        .catch((err: unknown) => ({ ok: false as const, reason: err instanceof Error ? err.message : String(err) }));
      if (outcome.ok) {
        await markEmailSent(db, e.id, outcome.providerMessageId);
        sent++;
      } else {
        await markEmailFailed(db, e.id, outcome.reason);
        failed++;
      }
    }
    remaining.set(c.workspaceId, remaining.get(c.workspaceId)! - queued.length);
    result.sent += sent;
    result.failed += failed;

    await trackAgentStep(db, {
      workspaceId: c.workspaceId,
      runId,
      campaignId: c.id,
      agent: "sender",
      step: "email.send",
      status: failed > 0 && sent === 0 ? "failed" : "succeeded",
      durationMs: Date.now() - started,
      count: sent,
      error: failed > 0 ? `${failed} of ${queued.length} emails failed to send. They won't be retried automatically.` : undefined,
      metadata: { failed },
    });
  }

  // Approved replies from the Closer go out from the same daily and plan allowance.
  for (const workspaceId of await workspacesWithReplies(db)) {
    if (!remaining.has(workspaceId)) {
      const [today, usage] = await Promise.all([mailer.remainingToday(workspaceId), getUsage(db, workspaceId)]);
      remaining.set(workspaceId, Math.min(today, usage.email.remaining));
    }
    const out = await sendApprovedReplies(db, mailer, workspaceId, Math.min(remaining.get(workspaceId)!, PER_CAMPAIGN_BATCH));
    remaining.set(workspaceId, remaining.get(workspaceId)! - out.sent - out.failed);
    result.replies = (result.replies ?? 0) + out.sent;
    result.failed += out.failed;
  }
  return result;
}
