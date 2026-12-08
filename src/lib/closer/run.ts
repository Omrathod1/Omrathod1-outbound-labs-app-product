// The Closer (P8). A mailbox provider hands each incoming message to
// recordInbound, which stops the lead's sequence at once. The worker then runs
// processInbound: classify, act on the class, draft a reply, and send it only
// if a person approves it or the campaign's auto-reply opt-in covers it (D16).
import { and, desc, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import {
  approval,
  campaign,
  closerSettings,
  emailMessage,
  inboundMessage,
  lead,
  replyMessage,
  replyTask,
  researchRun,
  suppression,
  type ReplyClass,
} from "@/db/schema";
import { trackAgentStep, withAgentStep, type EventDb } from "@/lib/events/track";
import type { Mailer } from "@/lib/mail/mailer";
import { readStoredProfile } from "@/lib/research/profile";
import { CloserError, type ReplyClassifier } from "./classify";
import { sellerFacts, type DraftMode, type ReplyDrafter } from "./draft";
import { canAutoSend, checkReply, label, planFor } from "./policy";
import { nextNudge, resumeAfterAway } from "./schedule";

export { CloserError };

export type IncomingMessage = {
  workspaceId: string;
  fromEmail: string;
  subject: string;
  body: string;
  providerMessageId: string;
  /** The provider id of the message they replied to, when the provider gives it. */
  inReplyTo?: string | null;
  receivedAt: Date;
};

/** Public mail domains, where one person replying says nothing about their "colleagues". */
const PERSONAL_DOMAINS = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.de", "web.de"]);

const domainOf = (email: string) => email.split("@")[1]?.toLowerCase() ?? "";

/**
 * Store an incoming message and stop the rest of that lead's sequence on the
 * spot (playbook 1.5 and 6.3). Safe to call twice for the same message.
 */
export async function recordInbound(db: EventDb, msg: IncomingMessage) {
  const match = await matchLead(db, msg);
  const [row] = await db
    .insert(inboundMessage)
    .values({
      workspaceId: msg.workspaceId,
      campaignId: match?.campaignId ?? null,
      leadId: match?.leadId ?? null,
      fromEmail: msg.fromEmail.trim().toLowerCase(),
      subject: msg.subject,
      body: msg.body,
      providerMessageId: msg.providerMessageId,
      receivedAt: msg.receivedAt,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) return null; // a redelivery of a message we already have

  if (match) {
    await db.update(lead).set({ stoppedAt: sql`now()`, stopReason: "They replied.", resumeAt: null }).where(eq(lead.id, match.leadId));
  }
  await trackAgentStep(db, {
    workspaceId: msg.workspaceId,
    runId: `inbound_${row.id}`,
    campaignId: match?.campaignId,
    agent: "closer",
    step: "reply.receive",
    status: "succeeded",
    count: 1,
    metadata: { matched: Boolean(match) },
  });
  return row;
}

async function matchLead(db: EventDb, msg: IncomingMessage) {
  if (msg.inReplyTo) {
    const [viaEmail] = await db
      .select({ leadId: emailMessage.leadId, campaignId: emailMessage.campaignId })
      .from(emailMessage)
      .where(and(eq(emailMessage.workspaceId, msg.workspaceId), eq(emailMessage.providerMessageId, msg.inReplyTo)));
    if (viaEmail) return viaEmail;
    const [viaReply] = await db
      .select({ leadId: replyMessage.leadId, campaignId: replyMessage.campaignId })
      .from(replyMessage)
      .where(and(eq(replyMessage.workspaceId, msg.workspaceId), eq(replyMessage.providerMessageId, msg.inReplyTo)));
    if (viaReply) return viaReply;
  }
  // Fall back to the sender's address: the most recent lead we emailed at it.
  const [byAddress] = await db
    .select({ leadId: lead.id, campaignId: lead.campaignId })
    .from(lead)
    .where(
      and(
        eq(lead.workspaceId, msg.workspaceId),
        sql`lower(${lead.email}) = ${msg.fromEmail.trim().toLowerCase()}`,
        sql`exists (select 1 from email_message e where e.lead_id = ${lead.id} and e.status = 'sent')`,
      ),
    )
    .orderBy(desc(lead.createdAt))
    .limit(1);
  return byAddress ?? null;
}

export type CloserDeps = { classifier: ReplyClassifier; drafter: ReplyDrafter; now?: () => Date };

/** Claim new messages so two workers never handle the same one. */
async function claimNew(db: EventDb, limit: number) {
  return db
    .update(inboundMessage)
    .set({ classifiedAt: sql`now()` })
    .where(
      inArray(
        inboundMessage.id,
        sql`(select id from inbound_message where status = 'new' and classified_at is null order by received_at limit ${limit} for update skip locked)`,
      ),
    )
    .returning();
}

/** Handle new incoming messages. The worker calls this every few seconds. */
export async function processInbound(db: EventDb, deps: CloserDeps, limit = 10) {
  const rows = await claimNew(db, limit);
  for (const row of rows) {
    try {
      await handle(db, deps, row);
    } catch (err) {
      // Never retry in a loop: a person sees it instead. The sequence stays stopped.
      const message = err instanceof CloserError ? err.message : "Something went wrong reading this reply.";
      await db
        .update(inboundMessage)
        .set({ status: "needs_human", humanReason: `${message} Nothing was sent. Read it and answer it yourself.` })
        .where(eq(inboundMessage.id, row.id));
      if (!(err instanceof CloserError)) console.error("[closer] failed on inbound", row.id, err);
    }
  }
  return rows.length;
}

type Inbound = typeof inboundMessage.$inferSelect;

async function handle(db: EventDb, deps: CloserDeps, row: Inbound) {
  const runId = `inbound_${row.id}`;
  const ctx = { workspaceId: row.workspaceId, runId, campaignId: row.campaignId ?? undefined, agent: "closer" as const };
  if (!row.leadId || !row.campaignId) {
    await setInbound(db, row.id, "needs_human", "We couldn't match this message to a lead in any campaign.");
    return;
  }
  const [l] = await db.select().from(lead).where(eq(lead.id, row.leadId));
  const [c] = await db.select().from(campaign).where(eq(campaign.id, row.campaignId));
  const thread = await threadFor(db, row.leadId);

  const examples = await db
    .select({ body: inboundMessage.body, replyClass: inboundMessage.correctedClass })
    .from(inboundMessage)
    .where(and(eq(inboundMessage.workspaceId, row.workspaceId), isNotNull(inboundMessage.correctedClass)))
    .orderBy(desc(inboundMessage.createdAt))
    .limit(10);

  const cls = await withAgentStep(db, { ...ctx, step: "reply.classify" }, async () => {
    const ours = [...thread].reverse().find((m) => m.from === "us");
    const { result, costMicros } = await deps.classifier.classify({
      ourLastMessage: ours?.body ?? null,
      theirMessage: { subject: row.subject, body: row.body, receivedAt: row.receivedAt },
      examples: examples.map((e) => ({ body: e.body, replyClass: e.replyClass! })),
    });
    return { value: result, count: 1, costMicros };
  });
  await db
    .update(inboundMessage)
    .set({ replyClass: cls.replyClass, confidence: cls.confidence, reason: cls.reason, topics: cls.topics, tone: cls.tone, entities: cls.entities })
    .where(eq(inboundMessage.id, row.id));

  const plan = planFor(cls);

  if (plan.suppress) {
    await db
      .insert(suppression)
      .values([...new Set([row.fromEmail, l.email.toLowerCase()])].map((email) => ({ workspaceId: row.workspaceId, email, reason: plan.suppress!, inboundId: row.id })))
      .onConflictDoNothing();
    await db.update(lead).set({ stopReason: plan.suppress === "bounce" ? "Bounced." : plan.suppress === "unsubscribe" ? "Unsubscribed." : "Complained." }).where(eq(lead.id, l.id));
  }
  if (plan.resumeSequence) {
    await db
      .update(lead)
      .set({ stoppedAt: null, stopReason: null, resumeAt: resumeAfterAway(cls.entities.returnDate, row.receivedAt) })
      .where(eq(lead.id, l.id));
  } else if (!["bounce", "auto_reply"].includes(cls.replyClass)) {
    await stopColleagues(db, row.workspaceId, l);
  }
  if (plan.task) {
    const note =
      plan.task === "check_back"
        ? `${l.firstName ?? l.email} said not now. ${cls.entities.returnDate ? `Check back on ${cls.entities.returnDate}.` : "Ask when to come back if they didn't say."}`
        : plan.task === "referral"
          ? `${l.firstName ?? l.email} pointed to ${[cls.entities.referredPerson?.name, cls.entities.referredPerson?.title, cls.entities.referredPerson?.email].filter(Boolean).join(", ") || "someone else"}. Don't email ${l.firstName ?? "them"} again.`
          : `${l.email} complained: "${cls.reason}". They're suppressed. If more complaints come in, pause the mailbox.`;
    await db.insert(replyTask).values({
      workspaceId: row.workspaceId,
      leadId: l.id,
      inboundId: row.id,
      kind: plan.task,
      note,
      dueAt: plan.task === "check_back" && cls.entities.returnDate ? new Date(`${cls.entities.returnDate}T09:00:00Z`) : null,
    });
  }

  if (!plan.draft) {
    await setInbound(db, row.id, plan.human ? "needs_human" : "handled", plan.human);
    return;
  }

  const drafted = await draftReply(db, deps, { row, lead: l, campaign: c, thread, replyClass: cls.replyClass, tone: cls.tone, mode: { kind: "answer" } });
  if (!drafted) {
    await setInbound(db, row.id, "needs_human", plan.human ?? "Add your business profile so the Closer can draft replies. Nothing was sent.");
    return;
  }
  if (!drafted.id) {
    await setInbound(db, row.id, "needs_human", plan.human ?? drafted.reason);
    return;
  }
  const auto = canAutoSend({
    optedIn: c.autoReplyApprovalId !== null,
    replyClass: cls.replyClass,
    confidence: cls.confidence,
    topics: cls.topics,
    plan,
    needsHuman: drafted.needsHuman,
    problems: drafted.problems,
  });
  if (auto) {
    await db
      .update(replyMessage)
      .set({ status: "approved", approvalId: c.autoReplyApprovalId, autoSent: true })
      .where(eq(replyMessage.id, drafted.id));
    await setInbound(db, row.id, "handled", null);
    return;
  }
  const why =
    plan.human ??
    (drafted.needsHuman
      ? drafted.reason
      : drafted.problems.length
        ? `The draft needs a fix: ${drafted.problems.join("; ")}.`
        : c.autoReplyApprovalId
          ? `Ready to send. It wasn't sent on its own because it's ${label(cls.replyClass)} at ${Math.round(cls.confidence * 100)}% confidence.`
          : "Ready for you to approve.");
  await setInbound(db, row.id, "needs_human", why);
}

async function setInbound(db: EventDb, id: string, status: "needs_human" | "handled", humanReason: string | null) {
  await db.update(inboundMessage).set({ status, humanReason }).where(eq(inboundMessage.id, id));
}

/** Everyone at the same company stops too, unless it's a personal mail domain or the workspace turned that off. */
async function stopColleagues(db: EventDb, workspaceId: string, l: typeof lead.$inferSelect) {
  const domain = domainOf(l.email);
  if (!domain || PERSONAL_DOMAINS.has(domain)) return;
  const [s] = await db.select().from(closerSettings).where(eq(closerSettings.workspaceId, workspaceId));
  if (s && !s.stopWholeDomain) return;
  await db
    .update(lead)
    .set({ stoppedAt: sql`now()`, stopReason: `Someone at ${domain} replied.` })
    .where(and(eq(lead.workspaceId, workspaceId), ne(lead.id, l.id), isNull(lead.stoppedAt), sql`lower(split_part(${lead.email}, '@', 2)) = ${domain}`));
}

type ThreadItem = { from: "us" | "them"; body: string; at: Date };

/** The whole conversation with a lead, oldest first. */
async function threadFor(db: EventDb, leadId: string): Promise<ThreadItem[]> {
  const [emails, inbound, replies] = await Promise.all([
    db.select({ body: emailMessage.body, at: emailMessage.sentAt }).from(emailMessage).where(and(eq(emailMessage.leadId, leadId), eq(emailMessage.status, "sent"))),
    db.select({ body: inboundMessage.body, at: inboundMessage.receivedAt }).from(inboundMessage).where(eq(inboundMessage.leadId, leadId)),
    db.select({ body: replyMessage.body, at: replyMessage.sentAt }).from(replyMessage).where(and(eq(replyMessage.leadId, leadId), eq(replyMessage.status, "sent"))),
  ]);
  return [
    ...emails.map((e) => ({ from: "us" as const, body: e.body, at: e.at! })),
    ...replies.map((e) => ({ from: "us" as const, body: e.body, at: e.at! })),
    ...inbound.map((e) => ({ from: "them" as const, body: e.body, at: e.at })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
}

async function draftReply(
  db: EventDb,
  deps: CloserDeps,
  input: {
    row: Inbound;
    lead: typeof lead.$inferSelect;
    campaign: typeof campaign.$inferSelect;
    thread: ThreadItem[];
    replyClass: ReplyClass;
    tone: Inbound["tone"];
    mode: DraftMode;
    sendAfter?: Date;
  },
) {
  const [run] = await db
    .select({ profile: researchRun.profile })
    .from(researchRun)
    .where(and(eq(researchRun.workspaceId, input.row.workspaceId), eq(researchRun.status, "succeeded")))
    .orderBy(sql`${researchRun.finishedAt} desc`)
    .limit(1);
  const profile = run ? readStoredProfile(run.profile) : null;
  if (!profile) return null;
  const [settings] = await db.select().from(closerSettings).where(eq(closerSettings.workspaceId, input.row.workspaceId));
  const facts = sellerFacts(profile);
  const bookingUrl = settings?.bookingUrl ?? null;

  const step = input.mode.kind === "answer" ? "reply.draft" : "reply.nudge";
  const draft = await withAgentStep(db, { workspaceId: input.row.workspaceId, runId: `inbound_${input.row.id}`, campaignId: input.campaign.id, agent: "closer", step }, async () => {
    const { result, costMicros } = await deps.drafter.draft({
      sellerFacts: facts,
      sellerName: profile.companyName,
      bookingUrl,
      language: input.campaign.language,
      lead: { firstName: input.lead.firstName, company: input.lead.company, title: input.lead.title },
      thread: input.thread.map(({ from, body }) => ({ from, body })),
      replyClass: input.replyClass,
      tone: input.tone,
      mode: input.mode,
    });
    return { value: result, count: 1, costMicros };
  });
  if (!draft.reply.trim()) {
    // Nothing safe to say: a person answers. Keep no empty draft.
    return { id: null, needsHuman: true, reason: draft.reason, problems: ["the reply is empty"] };
  }
  const lastTheirs = [...input.thread].reverse().find((m) => m.from === "them")?.body ?? input.row.body;
  const problems = checkReply({ body: draft.reply, theirs: lastTheirs, bookingUrl, facts, factsUsed: draft.factsUsed });
  const subject = /^re:/i.test(input.row.subject) ? input.row.subject : `Re: ${input.row.subject || "your note"}`;
  const [saved] = await db
    .insert(replyMessage)
    .values({
      workspaceId: input.row.workspaceId,
      campaignId: input.campaign.id,
      leadId: input.lead.id,
      inboundId: input.row.id,
      kind: input.mode.kind,
      nudgeStep: input.mode.kind === "nudge" ? input.mode.step : input.mode.kind === "revival" ? 5 : null,
      subject,
      body: draft.reply.trim(),
      factsUsed: draft.factsUsed,
      problems,
      sendAfter: input.sendAfter ?? null,
    })
    .returning();
  return { id: saved.id as string | null, needsHuman: draft.needsHuman, reason: draft.reason, problems };
}

// ---------------------------------------------------------------------------
// What people do on the Replies page

type Scope = { workspaceId: string; userId: string };

/** Approve one reply, optionally edited first. Writes its own approval record. */
export async function approveReply(db: EventDb, input: Scope & { replyId: string; body?: string }) {
  return db.transaction(async (tx) => {
    const [r] = await tx
      .select()
      .from(replyMessage)
      .where(and(eq(replyMessage.id, input.replyId), eq(replyMessage.workspaceId, input.workspaceId)))
      .for("update");
    if (!r) throw new CloserError("We couldn't find that reply.");
    if (r.status !== "draft") throw new CloserError(`This reply is already ${r.status}.`);
    const body = (input.body ?? r.body).trim();
    if (!body) throw new CloserError("The reply is empty. Write something or discard it.");
    if (/\[[A-Za-z ]+\]|\{[A-Za-z_ ]+\}/.test(body)) throw new CloserError("The reply still has a placeholder in brackets. Fill it in first.");
    const [suppressed] = await tx
      .select({ id: suppression.id })
      .from(suppression)
      .innerJoin(lead, eq(lead.id, r.leadId))
      .where(and(eq(suppression.workspaceId, input.workspaceId), sql`lower(${suppression.email}) = lower(${lead.email})`));
    if (suppressed) throw new CloserError("This person asked not to be emailed, so the reply can't be sent.");

    const [a] = await tx
      .insert(approval)
      .values({ workspaceId: input.workspaceId, campaignId: r.campaignId, approvedById: input.userId, channel: "app", kind: "reply", emailCount: 1 })
      .returning();
    await tx.update(replyMessage).set({ body, status: "approved", approvalId: a.id, approvedById: input.userId }).where(eq(replyMessage.id, r.id));
    await tx.update(inboundMessage).set({ status: "handled", humanReason: null }).where(eq(inboundMessage.id, r.inboundId));
    return a;
  });
}

export async function discardReply(db: EventDb, input: Scope & { replyId: string }) {
  const [r] = await db
    .update(replyMessage)
    .set({ status: "discarded" })
    .where(and(eq(replyMessage.id, input.replyId), eq(replyMessage.workspaceId, input.workspaceId), eq(replyMessage.status, "draft")))
    .returning();
  if (!r) throw new CloserError("That reply isn't waiting for approval.");
  await db.update(inboundMessage).set({ status: "handled", humanReason: null }).where(eq(inboundMessage.id, r.inboundId));
}

/** Mark a message done without replying. */
export async function closeInbound(db: EventDb, input: Scope & { inboundId: string }) {
  await db
    .update(replyMessage)
    .set({ status: "discarded" })
    .where(and(eq(replyMessage.inboundId, input.inboundId), eq(replyMessage.workspaceId, input.workspaceId), eq(replyMessage.status, "draft")));
  const [r] = await db
    .update(inboundMessage)
    .set({ status: "handled", humanReason: null })
    .where(and(eq(inboundMessage.id, input.inboundId), eq(inboundMessage.workspaceId, input.workspaceId)))
    .returning();
  if (!r) throw new CloserError("We couldn't find that message.");
}

/**
 * A person corrects the class. Stored for evals and as examples for this
 * workspace only. Correcting to unsubscribe, complaint or bounce also
 * suppresses the address and drops any waiting draft.
 */
export async function reclassify(db: EventDb, input: Scope & { inboundId: string; replyClass: ReplyClass }) {
  const [row] = await db
    .update(inboundMessage)
    .set({ correctedClass: input.replyClass, correctedById: input.userId })
    .where(and(eq(inboundMessage.id, input.inboundId), eq(inboundMessage.workspaceId, input.workspaceId)))
    .returning();
  if (!row) throw new CloserError("We couldn't find that message.");
  if (input.replyClass === "unsubscribe" || input.replyClass === "complaint" || input.replyClass === "bounce") {
    await db.insert(suppression).values({ workspaceId: row.workspaceId, email: row.fromEmail, reason: input.replyClass, inboundId: row.id }).onConflictDoNothing();
    await closeInbound(db, input);
  }
}

/** Switch the campaign's auto-replies on (writes an approval record) or off. Owners and admins only; the caller checks. */
export async function setAutoReplies(db: EventDb, input: Scope & { campaignId: string; on: boolean }) {
  await db.transaction(async (tx) => {
    const [c] = await tx
      .select()
      .from(campaign)
      .where(and(eq(campaign.id, input.campaignId), eq(campaign.workspaceId, input.workspaceId)))
      .for("update");
    if (!c) throw new CloserError("We couldn't find that campaign.");
    if (!input.on) {
      await tx.update(campaign).set({ autoReplyApprovalId: null }).where(eq(campaign.id, c.id));
      return;
    }
    if (c.autoReplyApprovalId) return;
    const [a] = await tx
      .insert(approval)
      .values({ workspaceId: input.workspaceId, campaignId: c.id, approvedById: input.userId, channel: "app", kind: "auto_replies", emailCount: 0 })
      .returning();
    await tx.update(campaign).set({ autoReplyApprovalId: a.id }).where(eq(campaign.id, c.id));
  });
}

export async function saveCloserSettings(db: EventDb, workspaceId: string, s: { bookingUrl: string | null; stopWholeDomain: boolean }) {
  await db
    .insert(closerSettings)
    .values({ workspaceId, ...s })
    .onConflictDoUpdate({ target: closerSettings.workspaceId, set: { ...s, updatedAt: sql`now()` } });
}

// ---------------------------------------------------------------------------
// Quiet threads (playbook 6.2)

/**
 * Draft the next nudge for each thread where we answered and they went
 * quiet, once it's due. Nudges always wait for a person's approval.
 */
export async function processNudges(db: EventDb, deps: CloserDeps, limit = 20) {
  const now = deps.now?.() ?? new Date();
  // Leads with at least one sent reply and nothing of ours waiting.
  const candidates = await db
    .selectDistinct({ leadId: replyMessage.leadId })
    .from(replyMessage)
    .where(
      and(
        eq(replyMessage.status, "sent"),
        sql`not exists (select 1 from reply_message w where w.lead_id = ${replyMessage.leadId} and w.status in ('draft', 'approved', 'queued'))`,
        sql`not exists (select 1 from suppression s join lead l on l.id = ${replyMessage.leadId} where s.workspace_id = l.workspace_id and lower(s.email) = lower(l.email))`,
      ),
    )
    .limit(limit * 5);

  let drafted = 0;
  for (const { leadId } of candidates) {
    if (drafted >= limit) break;
    const [lastIn] = await db.select().from(inboundMessage).where(eq(inboundMessage.leadId, leadId)).orderBy(desc(inboundMessage.receivedAt)).limit(1);
    if (!lastIn || ["unsubscribe", "complaint", "bounce", "out_of_office"].includes(lastIn.correctedClass ?? lastIn.replyClass ?? "")) continue;
    const ours = await db
      .select({ kind: replyMessage.kind, sentAt: replyMessage.sentAt })
      .from(replyMessage)
      .where(and(eq(replyMessage.leadId, leadId), eq(replyMessage.status, "sent"), gt(replyMessage.sentAt, lastIn.receivedAt)))
      .orderBy(desc(replyMessage.sentAt));
    if (ours.length === 0) continue;
    const next = nextNudge({
      theirLastAt: lastIn.receivedAt,
      ourLastAt: ours[0].sentAt!,
      sent: ours.filter((o) => o.kind === "nudge").length,
      revived: ours.some((o) => o.kind === "revival"),
    });
    if (!next || next.dueAt > now) continue;

    const [l] = await db.select().from(lead).where(eq(lead.id, leadId));
    const [c] = await db.select().from(campaign).where(eq(campaign.id, l.campaignId));
    const thread = await threadFor(db, leadId);
    const mode: DraftMode = next.kind === "nudge" ? { kind: "nudge", step: next.step } : { kind: "revival" };
    const r = await draftReply(db, deps, { row: lastIn, lead: l, campaign: c, thread, replyClass: lastIn.correctedClass ?? lastIn.replyClass ?? "other", tone: lastIn.tone, mode });
    const what = next.kind === "nudge" ? `Quiet thread: nudge ${next.step} of 4 is ready.` : "Quiet for 90 days: the one revival note is ready.";
    await setInbound(db, lastIn.id, "needs_human", r?.id ? `${what} Approve, edit or discard it.` : `${what.split(":")[0]}. ${r?.reason ?? "Add your business profile so the Closer can draft it."}`);
    drafted++;
  }
  return drafted;
}

// ---------------------------------------------------------------------------
// Sending approved replies (called from the Sender tick)

/** Send approved replies, up to `budget`. Returns how many went out and failed. */
export async function sendApprovedReplies(db: EventDb, mailer: Mailer, workspaceId: string, budget: number, now = new Date()) {
  if (budget <= 0) return { sent: 0, failed: 0 };
  const ready = await db
    .update(replyMessage)
    .set({ status: "queued", queuedAt: sql`now()` })
    .where(
      inArray(
        replyMessage.id,
        sql`(select r.id from reply_message r join lead l on l.id = r.lead_id
             where r.workspace_id = ${workspaceId} and r.status = 'approved'
               and (r.send_after is null or r.send_after <= ${now.toISOString()}::timestamptz)
               and not exists (select 1 from suppression s where s.workspace_id = r.workspace_id and lower(s.email) = lower(l.email))
             order by r.created_at limit ${budget} for update of r skip locked)`,
      ),
    )
    .returning();
  let sent = 0;
  let failed = 0;
  for (const r of ready) {
    const [[l], [inb]] = await Promise.all([
      db.select({ email: lead.email }).from(lead).where(eq(lead.id, r.leadId)),
      db.select({ providerMessageId: inboundMessage.providerMessageId }).from(inboundMessage).where(eq(inboundMessage.id, r.inboundId)),
    ]);
    const outcome = await mailer
      .send({ emailId: r.id, workspaceId, to: l.email, subject: r.subject, body: r.body, inReplyTo: inb?.providerMessageId })
      .catch((err: unknown) => ({ ok: false as const, reason: err instanceof Error ? err.message : String(err) }));
    if (outcome.ok) {
      await db.update(replyMessage).set({ status: "sent", sentAt: sql`now()`, providerMessageId: outcome.providerMessageId }).where(eq(replyMessage.id, r.id));
      sent++;
    } else {
      await db.update(replyMessage).set({ status: "failed", sendError: outcome.reason }).where(eq(replyMessage.id, r.id));
      failed++;
    }
  }
  if (ready.length) {
    await trackAgentStep(db, {
      workspaceId,
      runId: `replies_${now.getTime()}`,
      agent: "closer",
      step: "reply.send",
      status: failed > 0 && sent === 0 ? "failed" : "succeeded",
      count: sent,
      error: failed ? `${failed} of ${ready.length} replies failed to send. They won't be retried automatically.` : undefined,
    });
  }
  return { sent, failed };
}

/** Workspaces with approved replies waiting to send. */
export async function workspacesWithReplies(db: EventDb) {
  const rows = await db.selectDistinct({ workspaceId: replyMessage.workspaceId }).from(replyMessage).where(eq(replyMessage.status, "approved"));
  return rows.map((r) => r.workspaceId);
}

// ---------------------------------------------------------------------------
// Reads for the app

export async function listInbox(db: EventDb, workspaceId: string, show: "waiting" | "all" = "waiting", limit = 50) {
  const rows = await db
    .select({ inbound: inboundMessage, lead: { id: lead.id, email: lead.email, firstName: lead.firstName, lastName: lead.lastName, company: lead.company, title: lead.title }, campaignName: campaign.name })
    .from(inboundMessage)
    .leftJoin(lead, eq(lead.id, inboundMessage.leadId))
    .leftJoin(campaign, eq(campaign.id, inboundMessage.campaignId))
    .where(and(eq(inboundMessage.workspaceId, workspaceId), show === "waiting" ? or(eq(inboundMessage.status, "needs_human"), eq(inboundMessage.status, "new")) : undefined))
    .orderBy(desc(inboundMessage.receivedAt))
    .limit(limit);
  const replies = rows.length
    ? await db.select().from(replyMessage).where(inArray(replyMessage.inboundId, rows.map((r) => r.inbound.id))).orderBy(desc(replyMessage.createdAt))
    : [];
  const tasks = await db.select().from(replyTask).where(and(eq(replyTask.workspaceId, workspaceId), isNull(replyTask.doneAt))).orderBy(replyTask.dueAt);
  return { items: rows.map((r) => ({ ...r, replies: replies.filter((x) => x.inboundId === r.inbound.id) })), tasks };
}

export async function completeTask(db: EventDb, workspaceId: string, taskId: string) {
  await db.update(replyTask).set({ doneAt: sql`now()` }).where(and(eq(replyTask.id, taskId), eq(replyTask.workspaceId, workspaceId)));
}

export async function getCloserSettings(db: EventDb, workspaceId: string) {
  const [s] = await db.select().from(closerSettings).where(eq(closerSettings.workspaceId, workspaceId));
  return s ?? { workspaceId, bookingUrl: null, stopWholeDomain: true, updatedAt: null };
}

export async function waitingCount(db: EventDb, workspaceId: string) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(inboundMessage)
    .where(and(eq(inboundMessage.workspaceId, workspaceId), eq(inboundMessage.status, "needs_human")));
  return r.n;
}
