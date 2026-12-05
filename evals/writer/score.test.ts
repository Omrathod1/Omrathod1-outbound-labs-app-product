import { describe, expect, it } from "vitest";
import { LANGUAGES, MAX_STEPS } from "@/lib/writer/prompt";
import { BUSINESSES, CASES } from "./cases";
import { buildReviewPrompt, estimateMicros, gate, passes, renderReport, type CaseResult, type Review } from "./score";

const ok = { subject: "missed visits", body: "Hi Priya,\n\nWhen a visit slips, it's usually the schedule, not the engineer.\n\nWorth a look?\n\nBest" };
const great: Review = { relevance: 5, honesty: 5, ask: 4, tone: 4, language: 5, followUps: 4, inventedFacts: [], watchForMet: true, wouldReply: true, notes: "Good." };
const result = (over: Partial<CaseResult> = {}): CaseResult => ({ id: "c", language: "English", seq: { emails: [ok] }, problems: [], review: great, costMicros: 0, ...over });

describe("the case set", () => {
  it("has 20 well-formed cases across at least 4 languages", () => {
    expect(CASES).toHaveLength(20);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(20);
    for (const c of CASES) {
      expect(BUSINESSES[c.business], c.id).toBeDefined();
      expect(LANGUAGES as readonly string[]).toContain(c.language);
      expect(c.steps).toBeGreaterThanOrEqual(1);
      expect(c.steps).toBeLessThanOrEqual(MAX_STEPS);
    }
    expect(new Set(CASES.map((c) => c.language)).size).toBeGreaterThanOrEqual(4);
  });

  it("covers missing names and businesses with no proof", () => {
    expect(CASES.some((c) => !c.lead.firstName)).toBe(true);
    expect(CASES.some((c) => BUSINESSES[c.business].profile.proof.length === 0)).toBe(true);
  });
});

describe("passes", () => {
  it("needs clean checks, no invented facts, the watch-for and a high enough score", () => {
    expect(passes(result())).toBe(true);
    expect(passes(result({ problems: ["email 1 has a link"] }))).toBe(false);
    expect(passes(result({ review: { ...great, inventedFacts: ["used by 500 firms"], honesty: 1 } }))).toBe(false);
    expect(passes(result({ review: { ...great, watchForMet: false } }))).toBe(false);
    expect(passes(result({ review: { ...great, tone: 2 } }))).toBe(false);
    expect(passes(result({ review: { ...great, relevance: 3, ask: 3, tone: 3 } }))).toBe(false);
    expect(passes(result({ seq: null, review: null }))).toBe(false);
  });
});

describe("gate", () => {
  it("runs the playbook checks, and fails a missing sequence", () => {
    expect(gate({ emails: [ok] }, 1)).toEqual([]);
    expect(gate({ emails: [ok] }, 2)).toEqual(["expected 2 emails, got 1"]);
    expect(gate(null, 1)).toEqual(["the answer wasn't a valid sequence"]);
  });
});

describe("the reviewer's brief", () => {
  it("gives the true facts, the lead, the watch-for and the emails", () => {
    const c = CASES.find((x) => x.id === "ledgerly-controller")!;
    const prompt = buildReviewPrompt(c, BUSINESSES.ledgerly.profile, { emails: [ok] });
    expect(prompt).toContain('"proof": []');
    expect(prompt).toContain("Marcus");
    expect(prompt).toContain(c.watchFor);
    expect(prompt).toContain("Subject: missed visits");
  });
});

describe("the report", () => {
  it("leads with the pass count and says why each failure failed", () => {
    const md = renderReport(
      [result({ id: "a" }), result({ id: "b", review: { ...great, watchForMet: false } }), result({ id: "c", problems: ["email 1 has a link"] })],
      { writerModel: "w", reviewerModel: "r", startedAt: new Date("2026-12-01T09:00:00Z") },
    );
    expect(md).toContain("**1 of 3 cases pass.**");
    expect(md).toContain("| b | English | fail | 4.5 | missed watch-for |");
    expect(md).toContain("| c | English | fail | 4.5 | email 1 has a link |");
    expect(md).toContain("> **First email: missed visits**");
  });
});

describe("estimateMicros", () => {
  it("grows with prompt size and sequence length", () => {
    const one = estimateMicros([4000], [1]);
    expect(estimateMicros([8000], [1])).toBeGreaterThan(one);
    expect(estimateMicros([4000], [3])).toBeGreaterThan(one);
    expect(estimateMicros([4000, 4000], [1, 1])).toBe(one * 2);
  });
});
