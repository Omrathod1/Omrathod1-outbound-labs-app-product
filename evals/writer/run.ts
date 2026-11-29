// Runs the Writer quality test set against the real API and writes a report.
//
//   npm run eval:writer              shows the cases and the estimated cost, spends nothing
//   npm run eval:writer -- --yes     runs all 20
//   npm run eval:writer -- --yes --only=kestrel-no-name,nordlicht-gf
//
// Needs ANTHROPIC_API_KEY in the environment. Not part of CI: it costs money.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { WRITER_MODEL } from "@/lib/writer/batch-client";
import { EmailSequence, buildLeadMessage, buildSystem, parseSequence, threadSubjects } from "@/lib/writer/prompt";
import { BUSINESSES, CASES, type EvalCase } from "./cases";
import { PRICES, REVIEW_SYSTEM, Review, buildReviewPrompt, estimateMicros, gate, passes, renderReport, type CaseResult } from "./score";

const REVIEWER_MODEL = "claude-opus-5-5";
const FOLLOW_UP_DAYS = 3;
const PARALLEL = 4;

const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const cases = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
if (only && cases.length !== only.length) {
  console.error(`Unknown case: ${only.filter((id) => !CASES.some((c) => c.id === id)).join(", ")}`);
  process.exit(1);
}

const systemFor = (c: EvalCase) =>
  buildSystem(BUSINESSES[c.business].profile, { language: c.language, steps: c.steps, followUpDays: FOLLOW_UP_DAYS }, BUSINESSES[c.business].segment);

const estimate = estimateMicros(
  cases.map((c) => systemFor(c).length + buildLeadMessage(c.lead).length),
  cases.map((c) => c.steps),
);
console.log(`${cases.length} cases. Estimated cost at most $${(estimate / 1_000_000).toFixed(2)}.`);

if (!args.includes("--yes")) {
  for (const c of cases) console.log(`  ${c.id.padEnd(24)} ${c.language.padEnd(9)} ${c.steps === 1 ? "1 email " : `${c.steps} emails`}  ${c.watchFor}`);
  console.log("\nNothing was spent. Run again with --yes to start.");
  process.exit(0);
}

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY isn't set. Nothing was spent.");
  process.exit(1);
}
const client = new Anthropic({ apiKey, maxRetries: 3 });
const writerFormat = zodOutputFormat(EmailSequence);

async function runCase(c: EvalCase): Promise<CaseResult> {
  const result: CaseResult = { id: c.id, language: c.language, seq: null, problems: [], review: null, costMicros: 0 };

  // Same model and settings as the production Writer, on the real-time API so the run takes minutes, not an hour.
  const written = await client.messages.create({
    model: WRITER_MODEL,
    max_tokens: 4000,
    thinking: { type: "between_tools" },
    output_config: { effort: "medium", format: { type: "json_schema", schema: writerFormat.schema } },
    system: [{ type: "text", text: systemFor(c), cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: buildLeadMessage(c.lead) }],
  });
  result.costMicros += written.usage.input_tokens * PRICES.writer.input + written.usage.output_tokens * PRICES.writer.output;
  const text = written.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const parsed = written.stop_reason === "end_turn" ? parseSequence(text) : null;
  result.seq = parsed && threadSubjects(parsed);
  result.problems = gate(parsed, c.steps);
  if (!result.seq) return result;

  // Review even when a check failed, so the report shows what else is wrong.
  const reviewed = await client.beta.messages.parse({
    model: REVIEWER_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    system: REVIEW_SYSTEM,
    messages: [{ role: "user", content: buildReviewPrompt(c, BUSINESSES[c.business].profile, result.seq) }],
    output_config: { effort: "high", format: betaZodOutputFormat(Review) },
  });
  result.costMicros += reviewed.usage.input_tokens * PRICES.reviewer.input + reviewed.usage.output_tokens * PRICES.reviewer.output;
  result.review = reviewed.parsed_output ?? null;
  if (!result.review) result.problems.push("the reviewer's answer was incomplete");
  return result;
}

async function main() {
  const startedAt = new Date();
  const results: CaseResult[] = new Array(cases.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, cases.length) }, async () => {
      while (next < cases.length) {
        const i = next++;
        try {
          results[i] = await runCase(cases[i]);
        } catch (err) {
          const message = err instanceof Anthropic.APIError ? `API error ${err.status ?? ""}`.trim() : String(err);
          results[i] = { id: cases[i].id, language: cases[i].language, seq: null, problems: [message], review: null, costMicros: 0 };
        }
        console.log(`  ${passes(results[i]) ? "pass" : "fail"}  ${cases[i].id}`);
      }
    }),
  );

  const report = renderReport(results, { writerModel: WRITER_MODEL, reviewerModel: REVIEWER_MODEL, startedAt });
  const dir = join(process.cwd(), "evals", "writer", "reports");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${startedAt.toISOString().slice(0, 16).replace(":", "")}.md`);
  await writeFile(file, report);
  console.log(`\n${results.filter(passes).length} of ${results.length} pass. Report: ${file}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
