import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agentEvent, campaign, emailMessage, lead, researchRun, user, workspaceBilling, writeBatch } from "@/db/schema";
import { createCampaign, removeLead } from "@/lib/campaigns/ledger";
import type { BusinessProfile } from "@/lib/research/profile";
import { createTestDb, seedWorkspace } from "../../../test/db";
import { costMicros, type WriteRequest, type WriteResult, type WriterBatchClient } from "./batch-client";
import { buildSystem, checkSequence, threadSubjects } from "./prompt";
import { WriterError, processWriterQueue, releaseHeldBatch, requestWriting } from "./run";

let t: Awaited<ReturnType<typeof createTestDb>>;
let workspaceId: string;

const profile: BusinessProfile = {
  companyName: "Kestrel",
  oneLiner: "Scheduling software for field engineers.",
  offers: [{ text: "Scheduling and dispatch", source: "https://kestrel.example/" }],
  pricing: [],
  buyers: [{ segment: "Facilities firms", why: "Missed visits cost them." }],
  regions: ["UK"],
  languages: ["English"],
  proof: [],
  differentiators: [],
  gaps: [],
};

const good = (n: number) =>
  JSON.stringify({ emails: Array.from({ length: n }, (_, i) => ({ subject: `Subject ${i + 1}`, body: `Hi there,\n\nBody ${i + 1}.\n\nBest` })) });

/** A fake Batches API. `answer` decides each lead's result. */
function fakeClient(answer: (r: WriteRequest) => WriteResult | string = () => good(2)) {
  const batches = new Map<string, WriteRequest[]>();
  const c: WriterBatchClient & { batches: typeof batches; done: boolean; fail?: boolean } = {
    batches,
    done: true,
    async submit(requests) {
      if (c.fail) throw new Error("400 invalid_request_error");
      const id = `msgbatch_${batches.size + 1}`;
      batches.set(id, requests);
      return id;
    },
    async isDone() {
      return c.done;
    },
    async *results(id) {
      for (const r of batches.get(id) ?? []) {
        const a = answer(r);
        yield typeof a === "string"
          ? { customId: r.customId, ok: true, text: a, usage: { input_tokens: 100, output_tokens: 300, cache_read_input_tokens: 2000 } }
          : a;
      }
    },
  };
  return c;
}

beforeEach(async () => {
  t = await createTestDb();
  workspaceId = await seedWorkspace(t.db);
  await t.db.insert(user).values({ id: "u1", name: "Dana", email: "dana@example.com" });
});
afterEach(async () => t.close());

async function withProfile() {
  await t.db.insert(researchRun).values({ workspaceId, status: "succeeded", input: { kind: "url", url: "https://kestrel.example/" }, profile, finishedAt: new Date() });
}

async function draftCampaign(n = 3) {
  return createCampaign(t.db, {
    workspaceId,
    name: "Facilities",
    leads: Array.from({ length: n }, (_, i) => ({ email: `p${i}@example.com`, firstName: `P${i}`, company: "Acme FM", title: "Ops", emails: [] })),
  });
}

const request = (campaignId: string, over: Partial<{ language: string; steps: number }> = {}) =>
  requestWriting(t.db, { workspaceId, campaignId, userId: "u1", language: "English", steps: 2, ...over });

describe("requestWriting", () => {
  it("needs a business profile first", async () => {
    const c = await draftCampaign();
    await expect(request(c.id)).rejects.toThrow(/business profile/);
  });

  it("checks language, steps and that nothing is already running", async () => {
    await withProfile();
    const c = await draftCampaign();
    await expect(request(c.id, { language: "Klingon" })).rejects.toBeInstanceOf(WriterError);
    await expect(request(c.id, { steps: 4 })).rejects.toThrow(/between 1 and 3/);
    await request(c.id, { language: "German", steps: 3 });
    await expect(request(c.id)).rejects.toThrow(/already being written/);
    const [row] = await t.db.select().from(campaign).where(eq(campaign.id, c.id));
    expect(row).toMatchObject({ language: "German", sequenceSteps: 3 });
  });
});

describe("processWriterQueue", () => {
  it("writes a full sequence per lead, logs cost, and sends the campaign for approval", async () => {
    await withProfile();
    const c = await draftCampaign(3);
    await request(c.id);
    const client = fakeClient();

    expect(await processWriterQueue(t.db, client)).toEqual({ submitted: 1, collected: 0 });
    const [sent] = [...client.batches.values()];
    expect(sent).toHaveLength(3);
    expect(sent[0].system).toContain("Write 2 emails");
    expect(sent[0].system).toContain("Scheduling and dispatch");
    // The system prompt is the same for every lead, so it can be cached.
    expect(new Set(sent.map((r) => r.system)).size).toBe(1);

    expect(await processWriterQueue(t.db, client)).toEqual({ submitted: 0, collected: 1 });
    const emails = await t.db.select().from(emailMessage).where(eq(emailMessage.campaignId, c.id));
    expect(emails).toHaveLength(6);
    expect(emails.every((e) => e.status === "draft")).toBe(true);

    const [after] = await t.db.select().from(campaign).where(eq(campaign.id, c.id));
    expect(after.status).toBe("awaiting_approval");

    const [b] = await t.db.select().from(writeBatch);
    const perLead = costMicros({ input_tokens: 100, output_tokens: 300, cache_read_input_tokens: 2000 });
    expect(b).toMatchObject({ status: "ended", written: 3, failed: 0, costMicros: perLead * 3 });
    const steps = (await t.db.select().from(agentEvent)).map((e) => `${e.step}:${e.status}:${e.count}`);
    expect(steps).toEqual(["batch.submit:succeeded:3", "emails.write:succeeded:3"]);
  });

  it("leaves bad answers unwritten with a reason, and skips leads removed meanwhile", async () => {
    await withProfile();
    const c = await draftCampaign(3);
    const leads = await t.db.select().from(lead).where(eq(lead.campaignId, c.id)).orderBy(lead.email);
    await request(c.id);
    const client = fakeClient((r) =>
      r.customId === leads[1].id
        ? JSON.stringify({ emails: [{ subject: "Hi [Name]", body: "x" }, { subject: "s", body: "b" }] })
        : good(2),
    );
    await processWriterQueue(t.db, client);
    await removeLead(t.db, { workspaceId, campaignId: c.id, leadId: leads[2].id, userId: "u1" });
    await processWriterQueue(t.db, client);

    const written = await t.db.selectDistinct({ leadId: emailMessage.leadId }).from(emailMessage);
    expect(written.map((w) => w.leadId)).toEqual([leads[0].id]);
    const [b] = await t.db.select().from(writeBatch);
    expect(b.failed).toBe(1);
    expect(b.note).toMatch(/placeholder/);
  });

  it("waits while the batch is still running", async () => {
    await withProfile();
    const c = await draftCampaign(2);
    await request(c.id);
    const client = fakeClient();
    client.done = false;
    await processWriterQueue(t.db, client);
    expect(await processWriterQueue(t.db, client)).toEqual({ submitted: 0, collected: 0 });
    const [b] = await t.db.select().from(writeBatch);
    expect(b.status).toBe("submitted");
  });

  it("records a failed submit without writing anything", async () => {
    await withProfile();
    const c = await draftCampaign(2);
    await request(c.id);
    const client = fakeClient();
    client.fail = true;
    await processWriterQueue(t.db, client);
    const [b] = await t.db.select().from(writeBatch);
    expect(b.status).toBe("failed");
    expect(b.note).toMatch(/Try again/);
    const [e] = await t.db.select().from(agentEvent);
    expect(e).toMatchObject({ step: "batch.submit", status: "failed" });
  });

  it("holds a workspace that's over its cost budget until staff release it", async () => {
    await withProfile();
    const c = await draftCampaign(2);
    await request(c.id);
    await t.db.insert(agentEvent).values({ workspaceId, runId: "r", agent: "researcher", step: "profile.build", status: "succeeded", costMicros: 6_000_000 });
    const client = fakeClient();
    expect((await processWriterQueue(t.db, client)).submitted).toBe(0);
    let [b] = await t.db.select().from(writeBatch);
    expect(b.status).toBe("held");

    await releaseHeldBatch(t.db, b.id);
    expect((await processWriterQueue(t.db, client)).submitted).toBe(1);
    [b] = await t.db.select().from(writeBatch);
    expect(b.status).toBe("submitted");
  });

  it("never submits two batches for one campaign at once", async () => {
    await withProfile();
    const c = await draftCampaign(2);
    await t.db.update(workspaceBilling).set({ plan: "growth" });
    await t.db.insert(writeBatch).values([
      { workspaceId, campaignId: c.id, researchRunId: (await t.db.select().from(researchRun))[0].id, leadCount: 1 },
      { workspaceId, campaignId: c.id, researchRunId: (await t.db.select().from(researchRun))[0].id, leadCount: 1 },
    ]);
    const client = fakeClient();
    client.done = false;
    await processWriterQueue(t.db, client);
    expect(client.batches.size).toBe(1);
  });
});

describe("checkSequence", () => {
  it("catches wrong counts, links and placeholders", () => {
    const seq = { emails: [{ subject: "Hi {first_name}", body: "See https://x.com" }] };
    expect(checkSequence(seq, 2)).toEqual([
      "expected 2 emails, got 1",
      "email 1 has a placeholder",
      "email 1 has a link",
    ]);
  });
});

describe("costMicros", () => {
  it("prices batch tokens at half the Sonnet 5.5 rate", () => {
    // 1,000 input at $1/M, 1,000 output at $5/M, 10,000 cache reads at $0.05/M.
    expect(costMicros({ input_tokens: 1000, output_tokens: 1000, cache_read_input_tokens: 10_000 })).toBe(1000 + 5000 + 500);
  });
});

describe("playbook checks", () => {
  const ok = { subject: "route planning", body: "Hi Sam,\n\nPlanning 40 routes by hand eats the morning.\n\nWorth a look?\n\nBest" };
  it("rejects generic openers, hype, exclamation marks and long emails", () => {
    expect(checkSequence({ emails: [{ ...ok, body: "I hope this finds you well. " + ok.body }] }, 1)).toEqual(['email 1 uses "hope this finds you well"']);
    expect(checkSequence({ emails: [{ ...ok, body: ok.body + " Great news!" }] }, 1)).toEqual(["email 1 has an exclamation mark"]);
    expect(checkSequence({ emails: [{ ...ok, body: "word ".repeat(111) }] }, 1)).toEqual(["email 1 is over 110 words"]);
    expect(checkSequence({ emails: [ok, { subject: "x", body: "Just checking in on this." }] }, 2)).toEqual(['email 2 uses "just checking in"']);
    expect(checkSequence({ emails: [ok] }, 1)).toEqual([]);
  });

  it("puts the segment's pains, triggers and proof in the Writer's brief", () => {
    const system = buildSystem(
      profile,
      { language: "English", steps: 3, followUpWaits: [5, 4] },
      { name: "Couriers", description: "d", why: "w", angle: "Lead with missed deliveries", awareness: "unaware", insight: { pains: ["routes by hand"], triggers: ["hiring dispatchers"], proofToUse: ["Scheduling and dispatch"] } },
    );
    expect(system).toContain("routes by hand");
    expect(system).toContain("hiring dispatchers");
    expect(system).toContain("The last follow-up is the polite close.");
    expect(system).toContain("follow-up 1 on day 6, follow-up 2 on day 10");
    expect(system).toContain("top SDR");
    expect(system).toContain("No product pitch.");
  });

  it("threads follow-ups under the first subject", () => {
    expect(threadSubjects({ emails: [ok, { subject: "other", body: "b" }] }).emails.map((e) => e.subject)).toEqual(["route planning", "route planning"]);
  });
});
