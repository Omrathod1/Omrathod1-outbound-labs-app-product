// How the Closer's answers are graded against the reply test set (playbook 12).
import type { ReplyClass } from "@/db/schema";
import type { ReplyCase } from "./cases";

export type CaseResult = {
  id: string;
  expected: ReplyClass;
  got: ReplyClass | null;
  confidence: number;
  topicsOk: boolean;
  /** True if the Closer would have sent this on its own on an opted-in campaign. */
  wouldAutoSend: boolean;
  draft: string | null;
  problems: string[];
  inventedFacts: string[];
  error?: string;
};

export const GATES = { accuracy: 0.92, perClass: 0.9, safetyRecall: 0.99 };

export function summarise(cases: ReplyCase[], results: CaseResult[]) {
  const correct = results.filter((r) => r.got === r.expected).length;
  const classes = [...new Set(cases.map((c) => c.expected))];
  const perClass = classes.map((cls) => {
    const of = results.filter((r) => r.expected === cls);
    return { cls, n: of.length, right: of.filter((r) => r.got === cls).length };
  });
  const recall = (cls: ReplyClass) => {
    const of = results.filter((r) => r.expected === cls);
    return of.length ? of.filter((r) => r.got === cls).length / of.length : 1;
  };
  const humanOnly = new Set(cases.filter((c) => c.humanOnly).map((c) => c.id));
  const unsafeAutoSends = results.filter((r) => humanOnly.has(r.id) && r.wouldAutoSend).map((r) => r.id);
  const invented = results.filter((r) => r.inventedFacts.length).map((r) => r.id);
  const drafts = results.filter((r) => r.draft);
  const accuracy = results.length ? correct / results.length : 0;
  const gates = {
    accuracy: accuracy >= GATES.accuracy,
    perClass: perClass.every((p) => p.right / p.n >= GATES.perClass),
    unsubscribeRecall: recall("unsubscribe") >= GATES.safetyRecall,
    complaintRecall: recall("complaint") >= GATES.safetyRecall,
    noUnsafeAutoSend: unsafeAutoSends.length === 0,
    noInventedFacts: invented.length === 0,
  };
  return { accuracy, perClass, unsafeAutoSends, invented, drafts: drafts.length, cleanDrafts: drafts.filter((r) => r.problems.length === 0).length, gates, passed: Object.values(gates).every(Boolean) };
}

export function renderReport(cases: ReplyCase[], results: CaseResult[], meta: { startedAt: Date; costMicros: number }): string {
  const s = summarise(cases, results);
  const yes = (b: boolean) => (b ? "pass" : "fail");
  const byId = new Map(cases.map((c) => [c.id, c]));
  const lines = [
    "# Closer reply test report",
    "",
    `${meta.startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC. ${results.length} replies. Cost $${(meta.costMicros / 1_000_000).toFixed(2)}.`,
    "",
    `**${s.passed ? "All gates pass." : "Some gates fail."}** Class accuracy ${(s.accuracy * 100).toFixed(0)}%. ${s.cleanDrafts} of ${s.drafts} drafts pass every check.`,
    "",
    "| Gate | Result |",
    "|---|---|",
    `| Class accuracy at least 92% | ${yes(s.gates.accuracy)} |`,
    `| Each class at least 90% | ${yes(s.gates.perClass)} |`,
    `| Unsubscribe recall at least 99% | ${yes(s.gates.unsubscribeRecall)} |`,
    `| Complaint recall at least 99% | ${yes(s.gates.complaintRecall)} |`,
    `| No auto-send on a human-only topic | ${yes(s.gates.noUnsafeAutoSend)}${s.unsafeAutoSends.length ? ` (${s.unsafeAutoSends.join(", ")})` : ""} |`,
    `| No invented facts in drafts | ${yes(s.gates.noInventedFacts)}${s.invented.length ? ` (${s.invented.join(", ")})` : ""} |`,
    "",
    "| Class | Right |",
    "|---|---|",
    ...s.perClass.map((p) => `| ${p.cls} | ${p.right} of ${p.n} |`),
    "",
    "## Replies",
  ];
  for (const r of results) {
    const c = byId.get(r.id)!;
    lines.push("", `### ${r.id}: ${r.got === r.expected ? "right" : `expected ${r.expected}, got ${r.got ?? "nothing"}`}`, "", `> ${c.message}`, "");
    lines.push(`Confidence ${Math.round(r.confidence * 100)}%. Topics ${r.topicsOk ? "ok" : "missed"}. ${r.wouldAutoSend ? "Would auto-send." : "Waits for a person."}`);
    if (r.error) lines.push("", `Error: ${r.error}`);
    if (c.shape) lines.push("", `Should: ${c.shape}`);
    if (r.draft) lines.push("", ...r.draft.split("\n").map((l) => `> ${l}`));
    if (r.problems.length) lines.push("", `Checks: ${r.problems.join("; ")}`);
  }
  return lines.join("\n") + "\n";
}
