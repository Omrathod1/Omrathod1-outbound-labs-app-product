import { describe, expect, it } from "vitest";
import { REPLY_CLASSES } from "@/db/schema";
import { planFor } from "@/lib/closer/policy";
import { CASES, SELLER } from "./cases";
import { renderReport, summarise, type CaseResult } from "./score";

const right = (id: string, over: Partial<CaseResult> = {}): CaseResult => {
  const c = CASES.find((x) => x.id === id)!;
  return { id, expected: c.expected, got: c.expected, confidence: 0.95, topicsOk: true, wouldAutoSend: false, draft: null, problems: [], inventedFacts: [], ...over };
};

describe("the reply test set", () => {
  it("covers every class the playbook names, with unique ids", () => {
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    const covered = new Set(CASES.map((c) => c.expected));
    for (const c of REPLY_CLASSES.filter((x) => x !== "other")) expect(covered.has(c), c).toBe(true);
    expect(SELLER.facts.length).toBeGreaterThan(3);
  });

  it("marks human-only cases that the policy also routes to a person", () => {
    for (const c of CASES.filter((x) => x.humanOnly)) {
      expect(planFor({ replyClass: c.expected, confidence: 1, topics: c.topics ?? [] }).human, c.id).not.toBeNull();
    }
  });
});

describe("summarise", () => {
  it("passes when everything is right", () => {
    const s = summarise(CASES, CASES.map((c) => right(c.id)));
    expect(s.accuracy).toBe(1);
    expect(s.passed).toBe(true);
  });

  it("fails on a missed unsubscribe, an unsafe auto-send or an invented fact", () => {
    const base = CASES.map((c) => right(c.id));
    const swap = (id: string, over: Partial<CaseResult>) => base.map((r) => (r.id === id ? { ...r, ...over } : r));
    expect(summarise(CASES, swap("unsub", { got: "other" })).gates.unsubscribeRecall).toBe(false);
    expect(summarise(CASES, swap("dpa", { wouldAutoSend: true })).unsafeAutoSends).toEqual(["dpa"]);
    expect(summarise(CASES, swap("price-ask", { inventedFacts: ["x"] })).gates.noInventedFacts).toBe(false);
  });

  it("writes a report that leads with the gates", () => {
    const md = renderReport(CASES, CASES.map((c) => right(c.id)), { startedAt: new Date("2026-12-09T00:00:00Z"), costMicros: 120_000 });
    expect(md).toContain("**All gates pass.**");
    expect(md).toContain("| Unsubscribe recall at least 99% | pass |");
  });
});
