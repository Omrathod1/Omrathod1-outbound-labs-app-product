import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { agentEvent, approval, campaign, emailMessage, inboundMessage, lead, replyMessage, replyTask, researchRun, suppression, user } from "@/db/schema";
import { approveCampaign, createCampaign, submitForApproval } from "@/lib/campaigns/ledger";
import type { Mailer, OutgoingEmail } from "@/lib/mail/mailer";
import type { BusinessProfile } from "@/lib/research/profile";
import { runSenderTick } from "@/lib/sender/tick";
import { createTestDb, seedWorkspace } from "../../../test/db";
import { CloserError, type ReplyClassification, type ReplyClassifier } from "./classify";
import type { ReplyDraft, ReplyDrafter } from "./draft";
import { approveReply, processInbound, processNudges, reclassify, recordInbound, saveCloserSettings, setAutoReplies } from "./run";

let t: Awaited<ReturnType<typeof createTestDb>>;
let workspaceId: string;

const profile: BusinessProfile = {
  companyName: "Kestrel",
  oneLiner: "Scheduling software for field engineers.",
  offers: [{ text: "Scheduling and dispatch", source: "answers" }],
  pricing: [{ text: "Team plan, $39 per engineer a month", source: "answers" }],
  buyers: [],
  regions: ["UK"],
  languages: ["English"],
  proof: [],
  differentiators: [],
  gaps: [],
};

function fakeMailer() {
  const sent: OutgoingEmail[] = [];
  const mailer: Mailer = {
    remainingToday: async () => 1000,
    send: async (email) => {
      sent.push(email);
      return { ok: true, providerMessageId: `msg_${sent.length}` };
    },
  };
  return { mailer, sent };
}

const cls = (over: Partial<ReplyClassification> = {}): ReplyClassification => ({
  reason: "They asked how it works.",
  replyClass: "interested",
  confidence: 0.95,
  topics: [],
  tone: { length: "normal", formality: "casual", energy: "warm", stance: "friendly" },
  entities: { proposedTimes: [], returnDate: null, referredPerson: null },
  ...over,
});

function deps(c: Partial<ReplyClassification> | (() => never) = {}, d: Partial<ReplyDraft> = {}) {
  const drafts: unknown[] = [];
  const classifier: ReplyClassifier = {
    classify: async () => {
      if (typeof c === "function") c();
      return { result: cls(c as Partial<ReplyClassification>), costMicros: 50 };
    },
  };
  const drafter: ReplyDrafter = {
    draft: async (input) => {
      drafts.push(input);
      return {
        result: { reply: "Hi Ann,\n\nIt plans the day's visits for your engineers. The Team plan is $39 per engineer a month.\n\nHow many engineers do you run?", needsHuman: false, reason: "Answer and qualify.", factsUsed: ["Team plan, $39 per engineer a month"], ...d },
        costMicros: 900,
      };
    },
  };
  return { classifier, drafter, drafts };
}

beforeEach(async () => {
  t = await createTestDb();
  workspaceId = await seedWorkspace(t.db);
  await t.db.insert(user).values({ id: "u1", name: "Dana", email: "dana@example.com" });
  await t.db.insert(researchRun).values({ workspaceId, status: "succeeded", input: { kind: "url", url: "https://kestrel.example/" }, profile, finishedAt: new Date() });
});
afterEach(async () => t.close());

/** A live campaign with 2-step sequences, first emails sent. */
async function liveCampaign(emails = ["ann@acme.com", "bob@acme.com", "cat@gmail.com"]) {
  const c = await createCampaign(t.db, {
    workspaceId,
    name: "Test",
    leads: emails.map((email) => ({
      email,
      firstName: email.split("@")[0],
      emails: [
        { sequenceStep: 1, subject: "missed visits", body: "First" },
        { sequenceStep: 2, subject: "missed visits", body: "Second" },
      ],
    })),
  });
  await submitForApproval(t.db, { workspaceId, campaignId: c.id });
  await approveCampaign(t.db, { workspaceId, campaignId: c.id, userId: "u1", channel: "app" });
  const m = fakeMailer();
  await runSenderTick(t.db, m.mailer, "r1");
  const leads = await t.db.select().from(lead).where(eq(lead.campaignId, c.id)).orderBy(lead.email);
  return { campaignId: c.id, leads, ...m };
}

const inbound = (from: string, body: string, id = `in_${Math.random()}`, inReplyTo?: string) =>
  recordInbound(t.db, { workspaceId, fromEmail: from, subject: "Re: missed visits", body, providerMessageId: id, inReplyTo, receivedAt: new Date() });

const followUpsAfterWait = async () => {
  await t.db.execute(sql`update email_message set sent_at = now() - interval '10 days' where status = 'sent'`);
  const m = fakeMailer();
  await runSenderTick(t.db, m.mailer, "r2");
  return m.sent.filter((e) => e.body === "Second").map((e) => e.to).sort();
};

describe("recordInbound", () => {
  it("stops that lead's follow-ups at once and ignores a redelivery", async () => {
    const { leads, sent } = await liveCampaign(["ann@acme.com", "cat@gmail.com"]);
    const first = sent.find((e) => e.to === "ann@acme.com")!;
    const row = await inbound("ANN@acme.com", "sure, how does it work?", "in_1", "msg_x");
    expect(row?.leadId).toBe(leads[0].id);
    expect(await inbound("ann@acme.com", "sure", "in_1")).toBeNull();
    expect(first.subject).toBe("missed visits");
    expect(await followUpsAfterWait()).toEqual(["cat@gmail.com"]);
  });

  it("matches by the message they replied to", async () => {
    const { leads } = await liveCampaign(["ann@acme.com"]);
    const [e] = await t.db.select().from(emailMessage).where(and(eq(emailMessage.leadId, leads[0].id), eq(emailMessage.sequenceStep, 1)));
    const row = await inbound("someone.else@acme.com", "forwarded to me", "in_2", e.providerMessageId!);
    expect(row?.leadId).toBe(leads[0].id);
  });
});

describe("processInbound", () => {
  it("drafts a checked reply and waits for a person when the campaign didn't opt in", async () => {
    const { campaignId } = await liveCampaign();
    await inbound("ann@acme.com", "sure, tell me more, how does this actually work and what does it cost?");
    const d = deps();
    expect(await processInbound(t.db, d)).toBe(1);
    const [r] = await t.db.select().from(replyMessage);
    expect(r).toMatchObject({ status: "draft", campaignId, subject: "Re: missed visits", problems: [], autoSent: false });
    const [i] = await t.db.select().from(inboundMessage);
    expect(i).toMatchObject({ status: "needs_human", replyClass: "interested", humanReason: "Ready for you to approve." });
    const steps = (await t.db.select().from(agentEvent).where(eq(agentEvent.agent, "closer"))).map((e) => `${e.step}:${e.status}`);
    expect(steps).toEqual(["reply.receive:succeeded", "reply.classify:succeeded", "reply.draft:succeeded"]);
  });

  it("stops colleagues at the same company, but not at a personal mail domain", async () => {
    await liveCampaign();
    await inbound("ann@acme.com", "sure, tell me more");
    await processInbound(t.db, deps());
    expect(await followUpsAfterWait()).toEqual(["cat@gmail.com"]);
  });

  it("sends a reply a person approved, threaded under their message", async () => {
    await liveCampaign(["ann@acme.com"]);
    await inbound("ann@acme.com", "sure, tell me more, how does this actually work for us?", "in_9");
    await processInbound(t.db, deps());
    const [r] = await t.db.select().from(replyMessage);
    await approveReply(t.db, { workspaceId, userId: "u1", replyId: r.id, body: r.body + " " });
    const [a] = await t.db.select().from(approval).where(eq(approval.kind, "reply"));
    expect(a.emailCount).toBe(1);

    const m = fakeMailer();
    const tick = await runSenderTick(t.db, m.mailer, "r3");
    expect(tick.replies).toBe(1);
    expect(m.sent[0]).toMatchObject({ to: "ann@acme.com", inReplyTo: "in_9", subject: "Re: missed visits" });
    const [after] = await t.db.select().from(replyMessage);
    expect(after).toMatchObject({ status: "sent", approvalId: a.id });
  });

  it("sends on its own only on an opted-in campaign, at high confidence, with no human-only topic", async () => {
    const { campaignId } = await liveCampaign(["ann@acme.com", "bob@acme.com", "dan@acme.com"]);
    await setAutoReplies(t.db, { workspaceId, userId: "u1", campaignId, on: true });
    const [c] = await t.db.select().from(campaign).where(eq(campaign.id, campaignId));
    expect(c.autoReplyApprovalId).not.toBeNull();

    await inbound("ann@acme.com", "sure, tell me more, how does this actually work for teams like ours?", "a");
    await processInbound(t.db, deps());
    await inbound("bob@acme.com", "can we get a discount for 3 seats and what is the price?", "b");
    await processInbound(t.db, deps({ replyClass: "question", topics: ["pricing_negotiation"] }));
    await inbound("dan@acme.com", "maybe, how does it work exactly for us?", "c");
    await processInbound(t.db, deps({ confidence: 0.7 }));

    const replies = await t.db.select({ status: replyMessage.status, auto: replyMessage.autoSent, approvalId: replyMessage.approvalId, from: inboundMessage.providerMessageId }).from(replyMessage).innerJoin(inboundMessage, eq(inboundMessage.id, replyMessage.inboundId)).orderBy(inboundMessage.providerMessageId);
    expect(replies).toEqual([
      { status: "approved", auto: true, approvalId: c.autoReplyApprovalId, from: "a" },
      { status: "draft", auto: false, approvalId: null, from: "b" },
      { status: "draft", auto: false, approvalId: null, from: "c" },
    ]);
    const [b] = await t.db.select().from(inboundMessage).where(eq(inboundMessage.providerMessageId, "b"));
    expect(b.humanReason).toBe("They want to negotiate price, so a person answers.");
  });

  it("never auto-sends a draft that fails the checks", async () => {
    const { campaignId } = await liveCampaign(["ann@acme.com"]);
    await setAutoReplies(t.db, { workspaceId, userId: "u1", campaignId, on: true });
    await inbound("ann@acme.com", "sure, tell me more about how it works");
    await processInbound(t.db, deps({}, { reply: "Hi Ann, see https://kestrel.example/demo. 500 firms use us.", factsUsed: ["500 firms use us"] }));
    const [r] = await t.db.select().from(replyMessage);
    expect(r.status).toBe("draft");
    expect(r.problems).toEqual(["has a link that isn't the booking link", 'states something not in the facts: "500 firms use us"']);
  });

  it("unsubscribes: suppressed, nothing drafted, nothing more sends", async () => {
    await liveCampaign(["ann@acme.com"]);
    await inbound("ann@acme.com", "Stop emailing me.");
    const d = deps({ replyClass: "unsubscribe" });
    await processInbound(t.db, d);
    expect(d.drafts).toHaveLength(0);
    expect(await t.db.select({ email: suppression.email, reason: suppression.reason }).from(suppression)).toEqual([{ email: "ann@acme.com", reason: "unsubscribe" }]);
    const [i] = await t.db.select().from(inboundMessage);
    expect(i.status).toBe("handled");
  });

  it("complaints: suppressed, owner task, no reply", async () => {
    await liveCampaign(["ann@acme.com"]);
    await inbound("ann@acme.com", "This is spam, I will report you");
    const d = deps({ replyClass: "complaint", reason: "Calls it spam." });
    await processInbound(t.db, d);
    expect(d.drafts).toHaveLength(0);
    const [task] = await t.db.select().from(replyTask);
    expect(task.kind).toBe("complaint");
    const [i] = await t.db.select().from(inboundMessage);
    expect(i.status).toBe("needs_human");
  });

  it("out of office: the sequence waits until a business day after they're back", async () => {
    const { leads } = await liveCampaign(["ann@acme.com"]);
    await inbound("ann@acme.com", "Out until the 18th, back Monday");
    await processInbound(t.db, deps({ replyClass: "out_of_office", entities: { proposedTimes: [], returnDate: "2099-01-05", referredPerson: null } }));
    const [l] = await t.db.select().from(lead).where(eq(lead.id, leads[0].id));
    expect(l.stoppedAt).toBeNull();
    expect(l.resumeAt?.toISOString()).toBe("2099-01-06T09:00:00.000Z");
    expect(await followUpsAfterWait()).toEqual([]);
    await t.db.update(lead).set({ resumeAt: new Date(Date.now() - 1000) });
    expect(await followUpsAfterWait()).toEqual(["ann@acme.com"]);
  });

  it("not now and referrals leave a task", async () => {
    await liveCampaign(["ann@acme.com", "bob@acme.com"]);
    await inbound("ann@acme.com", "Maybe next quarter");
    await processInbound(t.db, deps({ replyClass: "not_now", entities: { proposedTimes: [], returnDate: "2027-04-01", referredPerson: null } }));
    await inbound("bob@acme.com", "Not me, talk to Priya in sales");
    await processInbound(t.db, deps({ replyClass: "referral", entities: { proposedTimes: [], returnDate: null, referredPerson: { name: "Priya", email: null, title: "Sales" } } }));
    const tasks = await t.db.select({ kind: replyTask.kind, dueAt: replyTask.dueAt, note: replyTask.note }).from(replyTask).orderBy(replyTask.kind);
    expect(tasks[0]).toMatchObject({ kind: "check_back", dueAt: new Date("2027-04-01T09:00:00Z") });
    expect(tasks[1].kind).toBe("referral");
    expect(tasks[1].note).toContain("Priya, Sales");
  });

  it("hands a failure to a person instead of retrying", async () => {
    await liveCampaign(["ann@acme.com"]);
    await inbound("ann@acme.com", "hello?");
    await processInbound(t.db, deps(() => { throw new CloserError("The AI service is busy."); }));
    const [i] = await t.db.select().from(inboundMessage);
    expect(i).toMatchObject({ status: "needs_human", humanReason: "The AI service is busy. Nothing was sent. Read it and answer it yourself." });
    expect(await processInbound(t.db, deps())).toBe(0);
  });

  it("asks for the business profile when there isn't one", async () => {
    await t.db.delete(researchRun);
    await liveCampaign(["ann@acme.com"]);
    await inbound("ann@acme.com", "sure, tell me more");
    await processInbound(t.db, deps());
    const [i] = await t.db.select().from(inboundMessage);
    expect(i.humanReason).toMatch(/business profile/);
  });
});

describe("the approval rule holds for replies", () => {
  it("refuses to approve or edit a reply outside the ledger", async () => {
    await liveCampaign(["ann@acme.com"]);
    await inbound("ann@acme.com", "sure, tell me more about it please");
    await processInbound(t.db, deps());
    const [r] = await t.db.select().from(replyMessage);
    await expect(t.db.update(replyMessage).set({ status: "approved" }).where(eq(replyMessage.id, r.id))).rejects.toThrow();
    await approveReply(t.db, { workspaceId, userId: "u1", replyId: r.id });
    await expect(t.db.update(replyMessage).set({ body: "Something else" }).where(eq(replyMessage.id, r.id))).rejects.toThrow();
    await expect(approveReply(t.db, { workspaceId, userId: "u1", replyId: r.id })).rejects.toThrow(/already approved/);
  });

  it("won't approve a reply to someone who unsubscribed meanwhile", async () => {
    await liveCampaign(["ann@acme.com"]);
    const row = await inbound("ann@acme.com", "sure, tell me more about it please");
    await processInbound(t.db, deps());
    await reclassify(t.db, { workspaceId, userId: "u1", inboundId: row!.id, replyClass: "unsubscribe" });
    const [r] = await t.db.select().from(replyMessage);
    expect(r.status).toBe("discarded");
    expect(await t.db.select().from(suppression)).toHaveLength(1);
  });
});

describe("processNudges", () => {
  it("drafts nudge 1 once it's due, and nothing before", async () => {
    await liveCampaign(["ann@acme.com"]);
    await inbound("ann@acme.com", "sure, tell me more about it please");
    await processInbound(t.db, deps());
    const [r] = await t.db.select().from(replyMessage);
    await approveReply(t.db, { workspaceId, userId: "u1", replyId: r.id });
    await runSenderTick(t.db, fakeMailer().mailer, "r4");

    const d = deps();
    expect(await processNudges(t.db, { ...d, now: () => new Date() })).toBe(0);
    await t.db.execute(sql`update inbound_message set received_at = now() - interval '6 days'`);
    await t.db.execute(sql`update reply_message set sent_at = now() - interval '5 days'`);
    expect(await processNudges(t.db, { ...d, now: () => new Date() })).toBe(1);
    const nudges = await t.db.select().from(replyMessage).where(eq(replyMessage.kind, "nudge"));
    expect(nudges).toHaveLength(1);
    expect(nudges[0]).toMatchObject({ nudgeStep: 1, status: "draft" });
    // A draft is waiting, so no second one.
    expect(await processNudges(t.db, { ...d, now: () => new Date() })).toBe(0);
  });
});

describe("settings", () => {
  it("lets the workspace keep colleagues emailing", async () => {
    await liveCampaign();
    await saveCloserSettings(t.db, workspaceId, { bookingUrl: null, stopWholeDomain: false });
    await inbound("ann@acme.com", "sure, tell me more");
    await processInbound(t.db, deps());
    expect(await followUpsAfterWait()).toEqual(["bob@acme.com", "cat@gmail.com"]);
  });
});
