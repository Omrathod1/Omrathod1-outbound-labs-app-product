import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agentEvent, researchRun } from "@/db/schema";
import { processResearchQueue, requestResearch } from "@/lib/research/run";
import type { BusinessProfile } from "@/lib/research/profile";
import type { ProfileWriter } from "@/lib/research/writer";
import { createTestDb, seedWorkspace } from "../../../test/db";
import { StrategistError, tidyProposal, type SegmentProposal, type SegmentStrategist } from "./propose";
import { currentSegments } from "./run";

let t: Awaited<ReturnType<typeof createTestDb>>;
let workspaceId: string;

beforeEach(async () => {
  t = await createTestDb();
  workspaceId = await seedWorkspace(t.db);
});
afterEach(async () => t.close());

const profile: BusinessProfile = {
  companyName: "Kestrel",
  oneLiner: "Scheduling software for field engineers.",
  offers: [{ text: "Scheduling and dispatch", source: "answers" }],
  pricing: [],
  buyers: [{ segment: "Facilities firms", why: "Missed visits cost them." }],
  regions: ["UK"],
  languages: ["English"],
  proof: [],
  differentiators: [],
  gaps: [],
};

function seg(name: string, fit: SegmentProposal["segments"][number]["fit"], language = "English") {
  return {
    name,
    description: "d",
    why: "w",
    angle: "a",
    pains: ["p"],
    triggers: ["t"],
    disqualifiers: ["x"],
    proofToUse: [],
    fit,
    language,
    awareness: "problem_aware" as const,
    filters: { industries: ["FM"], buyerTitles: ["COO"], championTitles: ["Ops manager"], companySizes: ["51-200"], regions: ["UK"] },
  };
}

const writer: ProfileWriter = { write: async () => ({ profile, costMicros: 1000, model: "m" }) };

describe("tidyProposal", () => {
  it("computes the fit score from its parts, clamps them, sorts and fixes languages", () => {
    const out = tidyProposal({
      segments: [
        seg("B", { problemFit: 20, proof: 5, reachability: 10, abilityToPay: 5 }),
        seg("A", { problemFit: 99, proof: 30, reachability: 18, abilityToPay: 12 }, "Elvish"),
      ],
    });
    expect(out.map((s) => [s.name, s.fitScore, s.language])).toEqual([
      ["A", 40 + 25 + 18 + 12, "English"],
      ["B", 40, "English"],
    ]);
  });
});

describe("segments after research", () => {
  it("stores segments for the profile and records a strategist step", async () => {
    await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "answers", sells: "Scheduling", buyers: "FM firms", regions: "UK" } });
    const strategist: SegmentStrategist = {
      propose: async () => ({
        proposal: { segments: [seg("Couriers", { problemFit: 30, proof: 10, reachability: 15, abilityToPay: 10 })] },
        costMicros: 50_000,
      }),
    };
    await processResearchQueue(t.db, { writer, strategist });
    const segments = await currentSegments(t.db, workspaceId);
    expect(segments.map((s) => [s.name, s.fitScore, s.rank])).toEqual([["Couriers", 65, 1]]);
    expect(segments[0].insight.triggers).toEqual(["t"]);
    const [e] = await t.db.select().from(agentEvent).where(eq(agentEvent.agent, "strategist"));
    expect(e).toMatchObject({ step: "segments.propose", status: "succeeded", count: 1, costMicros: 50_000 });
  });

  it("keeps the profile when segments fail", async () => {
    await requestResearch(t.db, { workspaceId, userId: null, request: { kind: "answers", sells: "Scheduling", buyers: "FM firms", regions: "UK" } });
    const strategist: SegmentStrategist = {
      propose: async () => {
        throw new StrategistError("The AI service returned an error (529).");
      },
    };
    await processResearchQueue(t.db, { writer, strategist });
    const [run] = await t.db.select().from(researchRun);
    expect(run.status).toBe("succeeded");
    const [e] = await t.db.select().from(agentEvent).where(eq(agentEvent.agent, "strategist"));
    expect(e).toMatchObject({ status: "failed", error: "The AI service returned an error (529)." });
  });
});
