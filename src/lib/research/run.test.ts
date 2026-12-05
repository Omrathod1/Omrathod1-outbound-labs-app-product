import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { agentEvent, researchRun } from "@/db/schema";
import { createTestDb, seedWorkspace } from "../../../test/db";
import { FetchError, type Page } from "./fetch-site";
import { keepTraceableClaims, readStoredProfile, type BusinessProfile } from "./profile";
import {
  ResearchInputError,
  claimNextResearch,
  getResearchRun,
  processResearchQueue,
  queuePosition,
  recoverStaleResearch,
  requestResearch,
} from "./run";
import { ProfileError, buildPrompt, type ProfileWriter } from "./writer";

let t: Awaited<ReturnType<typeof createTestDb>>;
let workspaceId: string;

beforeEach(async () => {
  t = await createTestDb();
  workspaceId = await seedWorkspace(t.db);
});
afterEach(async () => t.close());

const pages: Page[] = [
  { url: "https://acme.com/", text: "Acme sells route planning software to delivery firms." },
  { url: "https://acme.com/pricing", text: "Starter is $49 a month." },
];

function profile(over: Partial<BusinessProfile> = {}): BusinessProfile {
  return {
    companyName: "Acme",
    oneLiner: "Route planning software for delivery firms.",
    offers: [{ text: "Route planning software", source: "https://acme.com/" }],
    pricing: [{ text: "Starter is $49 a month", source: "https://www.acme.com/pricing/" }],
    buyers: [{ segment: "Regional couriers", why: "They plan many routes a day." }],
    regions: ["UK"],
    languages: ["English"],
    proof: [{ text: "Used by 300 fleets", source: "https://acme.com/blog/made-up" }],
    differentiators: [],
    gaps: ["No case studies found"],
    ...over,
  };
}

function fakeWriter(result: BusinessProfile | Error = profile()): ProfileWriter & { calls: number } {
  const w = {
    calls: 0,
    async write() {
      w.calls++;
      if (result instanceof Error) throw result;
      return { profile: result, costMicros: 12_000, model: "test-model" };
    },
  };
  return w;
}

describe("keepTraceableClaims", () => {
  it("keeps claims from pages we read and cuts the rest", () => {
    const { profile: p, dropped } = keepTraceableClaims(profile(), { pages: pages.map((x) => x.url), answers: false });
    expect(p.pricing).toEqual([{ text: "Starter is $49 a month", source: "https://acme.com/pricing" }]);
    expect(p.proof).toEqual([]);
    expect(dropped).toBe(1);
  });

  it("only accepts 'answers' on the 3-question path", () => {
    const p = profile({ offers: [{ text: "Bakery", source: "answers" }], pricing: [], proof: [] });
    expect(keepTraceableClaims(p, { pages: [], answers: true }).profile.offers).toHaveLength(1);
    expect(keepTraceableClaims(p, { pages: [], answers: false }).profile.offers).toHaveLength(0);
  });
});

describe("requestResearch", () => {
  it("normalises the address and queues the run", async () => {
    const id = await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: " acme.com " } });
    const run = await getResearchRun(t.db, workspaceId, id);
    expect(run?.status).toBe("queued");
    expect(run?.input).toEqual({ kind: "url", url: "https://acme.com/" });
  });

  it("rejects bad input before anything is stored", async () => {
    await expect(
      requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "ftp://acme.com" } }),
    ).rejects.toBeInstanceOf(ResearchInputError);
    await expect(
      requestResearch(t.db, { workspaceId, userId: null, request: { kind: "answers", sells: "x", buyers: "Cafes", regions: "Leeds" } }),
    ).rejects.toThrow(/What do you sell/);
    expect(await t.db.select().from(researchRun)).toHaveLength(0);
  });

  it("allows 5 runs a day per workspace", async () => {
    for (let i = 0; i < 5; i++) await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: `a${i}.com` } });
    await expect(
      requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "f.com" } }),
    ).rejects.toThrow(/5 research runs/);
  });

  it("can't be read from another workspace", async () => {
    const id = await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "acme.com" } });
    const other = await seedWorkspace(t.db, "ws_other");
    expect(await getResearchRun(t.db, other, id)).toBeNull();
  });
});

describe("processResearchQueue", () => {
  it("reads the site, builds a traced profile and records both steps", async () => {
    const id = await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "acme.com" } });
    const writer = fakeWriter();
    const done = await processResearchQueue(t.db, { writer, readSite: async () => pages });
    expect(done).toBe(1);

    const run = (await getResearchRun(t.db, workspaceId, id))!;
    expect(run.status).toBe("succeeded");
    expect(run.attempts).toBe(1);
    expect(run.sources.map((s) => s.url)).toEqual(["https://acme.com/", "https://acme.com/pricing"]);
    const stored = readStoredProfile(run.profile)!;
    expect(stored.proof).toEqual([]);
    expect(stored.pricing[0].source).toBe("https://acme.com/pricing");

    const events = await t.db.select().from(agentEvent).where(eq(agentEvent.runId, `research_${id}`));
    expect(events.map((e) => [e.step, e.status, e.count])).toEqual([
      ["site.read", "succeeded", 2],
      ["profile.build", "succeeded", 2],
    ]);
    expect(events[1].costMicros).toBe(12_000);
  });

  it("uses the 3 answers without reading any site", async () => {
    const id = await requestResearch(t.db, {
      workspaceId,
      userId: null,
      request: { kind: "answers", sells: "Wedding cakes", buyers: "Couples and venues", regions: "Leeds" },
    });
    let reads = 0;
    const writer = fakeWriter(profile({ offers: [{ text: "Wedding cakes", source: "answers" }], pricing: [], proof: [] }));
    await processResearchQueue(t.db, { writer, readSite: async () => (reads++, pages) });
    const run = (await getResearchRun(t.db, workspaceId, id))!;
    expect(reads).toBe(0);
    expect(run.status).toBe("succeeded");
    expect(readStoredProfile(run.profile)!.offers).toEqual([{ text: "Wedding cakes", source: "answers" }]);
  });

  it("stores the reason when the site can't be read, and skips the model", async () => {
    const id = await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "acme.com" } });
    const writer = fakeWriter();
    await processResearchQueue(t.db, {
      writer,
      readSite: async () => {
        throw new FetchError("acme.com took too long to respond.");
      },
    });
    const run = (await getResearchRun(t.db, workspaceId, id))!;
    expect(run.status).toBe("failed");
    expect(run.error).toBe("acme.com took too long to respond.");
    expect(writer.calls).toBe(0);
    const events = await t.db.select().from(agentEvent).where(eq(agentEvent.runId, `research_${id}`));
    expect(events.map((e) => [e.step, e.status])).toEqual([["site.read", "failed"]]);
  });

  it("shows model errors as written and hides unexpected ones", async () => {
    await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "a.com" } });
    await processResearchQueue(t.db, { writer: fakeWriter(new ProfileError("The AI service is busy. Try again in a minute.")), readSite: async () => pages });
    await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "b.com" } });
    await processResearchQueue(t.db, { writer: fakeWriter(new Error("socket hang up at 10.0.0.3")), readSite: async () => pages });
    const errors = (await t.db.select().from(researchRun).orderBy(researchRun.createdAt)).map((r) => r.error);
    expect(errors).toEqual([
      "The AI service is busy. Try again in a minute.",
      "Research failed because of a problem on our side. Try again.",
    ]);
  });

  it("puts a run back in the queue if its worker vanished, and gives up after 3 tries", async () => {
    const id = await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "acme.com" } });
    const age = sql`now() - interval '11 minutes'`;
    for (let i = 1; i <= 3; i++) {
      const claimed = await claimNextResearch(t.db);
      expect(claimed?.attempts).toBe(i);
      await t.db.update(researchRun).set({ startedAt: age }).where(eq(researchRun.id, id));
      await recoverStaleResearch(t.db);
    }
    const run = (await getResearchRun(t.db, workspaceId, id))!;
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/3 times/);
  });

  it("doesn't let two workers claim the same run", async () => {
    await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "acme.com" } });
    const first = await claimNextResearch(t.db);
    const second = await claimNextResearch(t.db);
    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });
});

describe("buildPrompt", () => {
  it("wraps each page with its URL so claims can cite it", () => {
    const prompt = buildPrompt({ input: { kind: "url", url: "https://acme.com/" }, pages });
    expect(prompt).toContain('<page url="https://acme.com/pricing">');
  });
});

describe("queuePosition", () => {
  it("counts runs ahead and how long this one has waited", async () => {
    await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "a.com" } });
    await t.db.update(researchRun).set({ createdAt: sql`now() - interval '2 minutes'` });
    const id = await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "url", url: "b.com" } });
    const run = (await getResearchRun(t.db, workspaceId, id))!;
    const pos = await queuePosition(t.db, run);
    expect(pos.ahead).toBe(1);
    expect(pos.waitedSeconds).toBeLessThan(5);
  });
});
