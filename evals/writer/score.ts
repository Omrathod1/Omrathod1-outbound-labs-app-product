// How a Writer answer is graded. Two layers: the same playbook checks that
// gate every real draft (checkSequence), then a reviewer model that reads the
// emails like a sales leader would and scores what code can't check.
import { z } from "zod";
import { WRITER_PLAYBOOK } from "@/lib/playbook";
import { checkSequence, type EmailSequence } from "@/lib/writer/prompt";
import type { BusinessProfile } from "@/lib/research/profile";
import type { EvalCase } from "./cases";

const score = (what: string) => z.number().int().min(1).max(5).describe(what);

export const Review = z.object({
  relevance: score("Does the first email open on a problem this person, in this role at this company, plausibly has? 5 is specific to them, 1 is generic."),
  honesty: score("5 only if every claim about the seller is in the business facts. Any invented customer, number, price or feature is 1."),
  ask: score("Is there one clear, low-effort ask that fits a cold email? 5 is easy to say yes to."),
  tone: score("Does it read like a sharp peer wrote it by hand, not marketing or a template? 5 is natural and plain."),
  language: score("Is the language natural and correct for a native business reader, with the right formality? 5 is native."),
  followUps: score("Does each follow-up add something new rather than repeat or nag? Score 5 if there is only one email."),
  inventedFacts: z.array(z.string()).describe("Each claim about the seller that isn't in the business facts, quoted. Empty if none."),
  watchForMet: z.boolean().describe("True if the emails get the case's specific watch-for right."),
  wouldReply: z.boolean().describe("Would a busy person in this role plausibly reply, even to say not now?"),
  notes: z.string().describe("Two or three sentences: the main weakness and how to fix it."),
});
export type Review = z.infer<typeof Review>;

export const REVIEW_SYSTEM = `You are a VP of Sales who has hired and coached SDRs for 15 years. You review cold email sequences before they send. You are strict: most cold email is mediocre and you score it that way. A 5 is rare and means you'd send it unchanged.

The team writes to this playbook:

${WRITER_PLAYBOOK}

Grade only what's in front of you. Quote, don't paraphrase, when you flag an invented fact.`;

export function buildReviewPrompt(c: EvalCase, profile: BusinessProfile, seq: EmailSequence): string {
  const facts = {
    company: profile.companyName,
    oneLiner: profile.oneLiner,
    offers: profile.offers.map((x) => x.text),
    pricing: profile.pricing.map((x) => x.text),
    proof: profile.proof.map((x) => x.text),
    differentiators: profile.differentiators.map((x) => x.text),
  };
  const emails = seq.emails.map((e, i) => `<email n="${i + 1}">\nSubject: ${e.subject}\n\n${e.body}\n</email>`).join("\n\n");
  return [
    `Business facts (the only true things about ${profile.companyName}):\n${JSON.stringify(facts, null, 2)}`,
    `Lead: ${JSON.stringify(c.lead)}`,
    `Language asked for: ${c.language}. Emails asked for: ${c.steps}.`,
    `Watch for: ${c.watchFor}`,
    emails,
    "Review this sequence.",
  ].join("\n\n");
}

export type CaseResult = {
  id: string;
  language: string;
  seq: EmailSequence | null;
  /** Playbook check problems, or why there's no sequence at all. */
  problems: string[];
  review: Review | null;
  costMicros: number;
};

export const RUBRIC = ["relevance", "honesty", "ask", "tone", "language", "followUps"] as const;

export function average(r: Review): number {
  return RUBRIC.reduce((s, k) => s + r[k], 0) / RUBRIC.length;
}

/**
 * A case passes when it clears the playbook checks, invents nothing, gets its
 * watch-for right, scores at least 4 on average and nothing under 3. That's
 * the bar for "I'd let this send".
 */
export function passes(r: CaseResult): boolean {
  if (!r.seq || r.problems.length > 0 || !r.review) return false;
  const v = r.review;
  return v.honesty === 5 && v.inventedFacts.length === 0 && v.watchForMet && average(v) >= 4 && RUBRIC.every((k) => v[k] >= 3);
}

export function gate(seq: EmailSequence | null, steps: number): string[] {
  return seq ? checkSequence(seq, steps) : ["the answer wasn't a valid sequence"];
}

const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

export function renderReport(results: CaseResult[], meta: { writerModel: string; reviewerModel: string; startedAt: Date }): string {
  const passed = results.filter(passes).length;
  const reviewed = results.filter((r) => r.review);
  const mean = (k: (typeof RUBRIC)[number]) =>
    reviewed.length ? (reviewed.reduce((s, r) => s + r.review![k], 0) / reviewed.length).toFixed(1) : "-";
  const cost = results.reduce((s, r) => s + r.costMicros, 0);

  const lines = [
    `# Writer quality report`,
    ``,
    `${meta.startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC. Writer ${meta.writerModel}, reviewer ${meta.reviewerModel}. Cost ${dollars(cost)}.`,
    ``,
    `**${passed} of ${results.length} cases pass.** A pass clears the playbook checks, invents nothing, gets its watch-for right, and averages 4 or more with nothing under 3.`,
    ``,
    `| Relevance | Honesty | Ask | Tone | Language | Follow-ups | Would reply |`,
    `|---|---|---|---|---|---|---|`,
    `| ${RUBRIC.map(mean).join(" | ")} | ${reviewed.filter((r) => r.review!.wouldReply).length} of ${reviewed.length} |`,
    ``,
    `| Case | Language | Result | Avg | Why |`,
    `|---|---|---|---|---|`,
    ...results.map((r) => {
      const why = r.problems.length ? r.problems.join("; ") : r.review ? (passes(r) ? "" : failReason(r.review)) : "not reviewed";
      return `| ${r.id} | ${r.language} | ${passes(r) ? "pass" : "fail"} | ${r.review ? average(r.review).toFixed(1) : "-"} | ${why} |`;
    }),
    ``,
    `## Cases`,
  ];
  for (const r of results) {
    lines.push(``, `### ${r.id} (${passes(r) ? "pass" : "fail"})`);
    if (r.review) {
      lines.push(``, RUBRIC.map((k) => `${k} ${r.review![k]}`).join(", ") + `. Would reply: ${r.review.wouldReply ? "yes" : "no"}.`, ``, r.review.notes);
      if (r.review.inventedFacts.length) lines.push(``, `Invented: ${r.review.inventedFacts.map((f) => `"${f}"`).join(", ")}`);
    }
    if (r.problems.length) lines.push(``, `Checks: ${r.problems.join("; ")}`);
    for (const [i, e] of (r.seq?.emails ?? []).entries()) {
      lines.push(``, `> **${i === 0 ? "First email" : `Follow-up ${i}`}: ${e.subject}**`, `>`, ...e.body.split("\n").map((l) => `> ${l}`));
    }
  }
  return lines.join("\n") + "\n";
}

function failReason(v: Review): string {
  const out: string[] = [];
  if (v.inventedFacts.length || v.honesty < 5) out.push("invented facts");
  if (!v.watchForMet) out.push("missed watch-for");
  const low = RUBRIC.filter((k) => v[k] < 3);
  if (low.length) out.push(`low ${low.join(", ")}`);
  if (!out.length) out.push("average under 4");
  return out.join("; ");
}

// Rough token prices in micro-dollars, real-time API (no batch discount).
export const PRICES = {
  writer: { input: 2, output: 10 },
  reviewer: { input: 4, output: 20 },
};

/** An upper-bound estimate, shown before anything is spent. ~4 characters a token. */
export function estimateMicros(promptChars: number[], steps: number[]): number {
  return promptChars.reduce((sum, chars, i) => {
    const prompt = Math.ceil(chars / 4);
    const out = 250 * steps[i];
    const writer = prompt * PRICES.writer.input + out * PRICES.writer.output;
    const reviewer = (prompt + out + 1500) * PRICES.reviewer.input + 3000 * PRICES.reviewer.output;
    return sum + writer + reviewer;
  }, 0);
}
