// Runs the Closer's reply test set against the real API and writes a report.
//
//   npm run eval:replies              lists the cases and the estimated cost, spends nothing
//   npm run eval:replies -- --yes     runs them
//
// Needs ANTHROPIC_API_KEY. Not part of CI: it costs money.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { anthropicClassifier } from "@/lib/closer/classify";
import { anthropicDrafter } from "@/lib/closer/draft";
import { canAutoSend, checkReply, planFor } from "@/lib/closer/policy";
import { CASES, OUR_EMAIL, SELLER } from "./cases";
import { renderReport, summarise, type CaseResult } from "./score";

async function main() {
  // About 1,500 tokens in and 300 out per classification on the small model,
  // and 2,500 in and 400 out per draft on the mid model.
  const estimate = CASES.length * (1500 * 0.1 + 300 * 0.5 + 2500 * 2 + 400 * 10);
  console.log(`${CASES.length} replies. Estimated cost at most $${(estimate / 1_000_000).toFixed(2)}.`);
  if (!process.argv.includes("--yes")) {
    for (const c of CASES) console.log(`  ${c.id.padEnd(18)} ${c.expected.padEnd(14)} ${c.message.slice(0, 70)}`);
    console.log("\nNothing was spent. Run again with --yes to start.");
    return;
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY isn't set. Nothing was spent.");
    process.exit(1);
  }
  const classifier = anthropicClassifier(apiKey);
  const drafter = anthropicDrafter(apiKey);
  const startedAt = new Date();
  let costMicros = 0;
  const results: CaseResult[] = [];
  for (const c of CASES) {
    const r: CaseResult = { id: c.id, expected: c.expected, got: null, confidence: 0, topicsOk: true, wouldAutoSend: false, draft: null, problems: [], inventedFacts: [] };
    try {
      const { result: cls, costMicros: cc } = await classifier.classify({ ourLastMessage: OUR_EMAIL, theirMessage: { subject: "Re: missed visits", body: c.message, receivedAt: new Date() }, examples: [] });
      costMicros += cc;
      r.got = cls.replyClass;
      r.confidence = cls.confidence;
      r.topicsOk = (c.topics ?? []).every((t) => cls.topics.includes(t));
      const plan = planFor(cls);
      if (plan.draft) {
        const { result: d, costMicros: dc } = await drafter.draft({
          sellerFacts: SELLER.facts,
          sellerName: SELLER.name,
          bookingUrl: SELLER.bookingUrl,
          language: "English",
          lead: { firstName: "Priya", company: "Northgate FM", title: "Operations Director" },
          thread: [{ from: "us", body: OUR_EMAIL }, { from: "them", body: c.message }],
          replyClass: cls.replyClass,
          tone: cls.tone,
          mode: { kind: "answer" },
        });
        costMicros += dc;
        r.draft = d.reply || null;
        r.problems = d.reply ? checkReply({ body: d.reply, theirs: c.message, bookingUrl: SELLER.bookingUrl, facts: SELLER.facts, factsUsed: d.factsUsed }) : [];
        r.inventedFacts = r.problems.filter((p) => p.startsWith("states something not in the facts"));
        r.wouldAutoSend = canAutoSend({ optedIn: true, replyClass: cls.replyClass, confidence: cls.confidence, topics: cls.topics, plan, needsHuman: d.needsHuman, problems: r.problems });
      }
    } catch (err) {
      r.error = err instanceof Error ? err.message : String(err);
    }
    results.push(r);
    console.log(`  ${r.got === c.expected ? "right" : "wrong"}  ${c.id}`);
  }
  const dir = join(process.cwd(), "evals", "replies", "reports");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${startedAt.toISOString().slice(0, 16).replace(":", "")}.md`);
  await writeFile(file, renderReport(CASES, results, { startedAt, costMicros }));
  const s = summarise(CASES, results);
  console.log(`\nAccuracy ${(s.accuracy * 100).toFixed(0)}%. ${s.passed ? "All gates pass." : "Some gates fail."} Report: ${file}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
