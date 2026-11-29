import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { agentEvent, campaign, emailMessage, user, workspaceBilling } from "@/db/schema";
import { approveCampaign, createCampaign, pauseCampaign, queueApprovedEmails, submitForApproval } from "@/lib/campaigns/ledger";
import type { Mailer, OutgoingEmail } from "@/lib/mail/mailer";
import { getUsage } from "@/lib/billing/usage";
import { createTestDb, seedWorkspace } from "../../../test/db";
import { runSenderTick } from "./tick";

let t: Awaited<ReturnType<typeof createTestDb>>;
let workspaceId: string;

function fakeMailer(opts: { remaining?: number; failFor?: string } = {}) {
  const sent: OutgoingEmail[] = [];
  const mailer: Mailer = {
    remainingToday: async () => opts.remaining ?? 1000,
    send: async (email) => {
      if (email.to === opts.failFor) return { ok: false, reason: "Mailbox rejected the address." };
      sent.push(email);
      return { ok: true, providerMessageId: `msg_${sent.length}` };
    },
  };
  return { mailer, sent };
}

async function approvedCampaign() {
  const c = await createCampaign(t.db, {
    workspaceId,
    name: "Test",
    leads: ["a", "b", "c"].map((n) => ({
      email: `${n}@example.com`,
      emails: [
        { sequenceStep: 1, subject: `Hi ${n}`, body: "First" },
        { sequenceStep: 2, subject: `Re: Hi ${n}`, body: "Follow-up" },
      ],
    })),
  });
  await submitForApproval(t.db, { workspaceId, campaignId: c.id });
  await approveCampaign(t.db, { workspaceId, campaignId: c.id, userId: "u1", channel: "app" });
  return c.id;
}

const statuses = async (campaignId: string) =>
  (await t.db.select().from(emailMessage).where(eq(emailMessage.campaignId, campaignId)))
    .map((e) => `${e.sequenceStep}:${e.status}`)
    .sort();

beforeEach(async () => {
  t = await createTestDb();
  workspaceId = await seedWorkspace(t.db);
  await t.db.insert(user).values({ id: "u1", name: "Dana", email: "dana@example.com" });
});
afterEach(async () => {
  await t.close();
});

describe("runSenderTick", () => {
  it("leaves approved emails waiting when no mailbox is connected", async () => {
    const id = await approvedCampaign();
    expect(await runSenderTick(t.db, null, "r")).toEqual({ campaigns: 0, sent: 0, failed: 0, overPlan: [] });
    expect(await statuses(id)).toEqual(["1:approved", "1:approved", "1:approved", "2:approved", "2:approved", "2:approved"]);
  });

  it("sends first emails now and follow-ups only after the wait", async () => {
    const id = await approvedCampaign();
    const { mailer, sent } = fakeMailer();

    await runSenderTick(t.db, mailer, "r1");
    expect(sent.map((s) => s.subject).sort()).toEqual(["Hi a", "Hi b", "Hi c"]);

    // A second tick right away sends nothing: the first follow-up waits 5 days.
    expect((await runSenderTick(t.db, mailer, "r2")).sent).toBe(0);
    await t.db.execute(sql`update email_message set sent_at = now() - interval '4 days' where status = 'sent'`);
    expect((await runSenderTick(t.db, mailer, "r2b")).sent).toBe(0);

    await t.db.execute(sql`update email_message set sent_at = now() - interval '5 days' where status = 'sent'`);
    expect((await runSenderTick(t.db, mailer, "r3")).sent).toBe(3);
    expect(await statuses(id)).toEqual(["1:sent", "1:sent", "1:sent", "2:sent", "2:sent", "2:sent"]);

    const [row] = await t.db.select().from(emailMessage).where(eq(emailMessage.subject, "Hi a"));
    expect(row.providerMessageId).toMatch(/^msg_/);
  });

  it("spaces a 3-email sequence on day 1, 6 and 10", async () => {
    const c = await createCampaign(t.db, {
      workspaceId,
      name: "Three",
      leads: [{ email: "z@example.com", emails: [1, 2, 3].map((n) => ({ sequenceStep: n, subject: n === 1 ? "Hi" : "Re: Hi", body: `Step ${n}` })) }],
    });
    await submitForApproval(t.db, { workspaceId, campaignId: c.id });
    await approveCampaign(t.db, { workspaceId, campaignId: c.id, userId: "u1", channel: "app" });
    const { mailer } = fakeMailer();
    const ageSent = (days: number) => t.db.execute(sql`update email_message set sent_at = now() - make_interval(days => ${days}) where status = 'sent'`);

    await runSenderTick(t.db, mailer, "d1");
    await ageSent(5);
    expect((await runSenderTick(t.db, mailer, "d6")).sent).toBe(1);
    // Step 3 waits 4 days after step 2, not 5 and not from the first email.
    await t.db.execute(sql`update email_message set sent_at = now() - interval '3 days' where sequence_step = 2`);
    expect((await runSenderTick(t.db, mailer, "d9")).sent).toBe(0);
    await t.db.execute(sql`update email_message set sent_at = now() - interval '4 days' where sequence_step = 2`);
    expect((await runSenderTick(t.db, mailer, "d10")).sent).toBe(1);
    expect(await statuses(c.id)).toEqual(["1:sent", "2:sent", "3:sent"]);
  });

  it("stops at the workspace's daily limit", async () => {
    await approvedCampaign();
    const { mailer, sent } = fakeMailer({ remaining: 2 });
    await runSenderTick(t.db, mailer, "r");
    expect(sent).toHaveLength(2);
  });

  it("records failures without retrying them", async () => {
    const id = await approvedCampaign();
    const { mailer } = fakeMailer({ failFor: "b@example.com" });
    expect(await runSenderTick(t.db, mailer, "r")).toMatchObject({ sent: 2, failed: 1 });

    const failed = (await t.db.select().from(emailMessage).where(eq(emailMessage.status, "failed")))[0];
    expect(failed.sendError).toBe("Mailbox rejected the address.");
    const [event] = await t.db.select().from(agentEvent).where(eq(agentEvent.step, "email.send"));
    expect(event).toMatchObject({ agent: "sender", status: "succeeded", count: 2, campaignId: id });
    expect(event.error).toContain("1 of 3 emails failed");
  });

  it("sends nothing for a paused campaign", async () => {
    const id = await approvedCampaign();
    await pauseCampaign(t.db, { workspaceId, campaignId: id, reason: "Paused by you." });
    const { mailer, sent } = fakeMailer();
    await runSenderTick(t.db, mailer, "r");
    expect(sent).toHaveLength(0);
  });

  it("stops at the plan's email allowance and waits for the owner", async () => {
    await approvedCampaign();
    // A trial includes 750 emails once. Pretend 749 are used.
    const { mailer, sent } = fakeMailer();
    const before = await getUsage(t.db, workspaceId);
    expect(before.email.remaining).toBe(750);
    await t.db.update(workspaceBilling).set({ plan: "trial" }).where(eq(workspaceBilling.workspaceId, workspaceId));
    await seedSentEmails(749);
    const result = await runSenderTick(t.db, mailer, "r");
    expect(sent).toHaveLength(1);
    expect(result.overPlan).toEqual([]);
    expect((await runSenderTick(t.db, mailer, "r")).overPlan).toEqual([workspaceId]);
    expect(sent).toHaveLength(1);
  });

  it("threads follow-ups under the first email", async () => {
    const id = await approvedCampaign();
    await t.db.update(campaign).set({ followUpWaits: [0] }).where(eq(campaign.id, id));
    const { mailer, sent } = fakeMailer();
    await runSenderTick(t.db, mailer, "r");
    await runSenderTick(t.db, mailer, "r");
    const followUps = sent.filter((e) => e.subject.startsWith("Re:"));
    expect(followUps).toHaveLength(3);
    expect(followUps.every((e) => e.inReplyTo?.startsWith("msg_"))).toBe(true);
    expect(sent.filter((e) => !e.subject.startsWith("Re:")).every((e) => e.inReplyTo === undefined)).toBe(true);
  });
});

async function seedSentEmails(n: number) {
  const c = await createCampaign(t.db, {
    workspaceId,
    name: "Old",
    leads: Array.from({ length: n }, (_, i) => ({ email: `old${i}@example.com`, emails: [{ sequenceStep: 1, subject: "s", body: "b" }] })),
  });
  await submitForApproval(t.db, { workspaceId, campaignId: c.id });
  await approveCampaign(t.db, { workspaceId, campaignId: c.id, userId: "u1", channel: "app" });
  await queueApprovedEmails(t.db, { workspaceId, campaignId: c.id, limit: n });
  await t.db.update(emailMessage).set({ status: "sent", sentAt: sql`now()` }).where(eq(emailMessage.campaignId, c.id));
  await t.db.update(campaign).set({ status: "completed" }).where(eq(campaign.id, c.id));
}
