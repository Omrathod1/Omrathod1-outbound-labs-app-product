// The always-on worker (D9: runs on Railway). Start with `npm run worker`.
// It owns the job queue and the Sender tick; the web app never sends email.
//
// DATABASE_URL here should be a session connection (Supabase port 5432),
// not the transaction pooler: the job queue holds locks across statements.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { PgBoss } from "pg-boss";
import * as schema from "@/db/schema";
import { runSenderTick } from "@/lib/sender/tick";
import { processResearchQueue } from "@/lib/research/run";
import { anthropicWriter } from "@/lib/research/writer";
import { anthropicStrategist } from "@/lib/strategist/propose";
import { anthropicBatchClient } from "@/lib/writer/batch-client";
import { processWriterQueue } from "@/lib/writer/run";
import { anthropicClassifier } from "@/lib/closer/classify";
import { anthropicDrafter } from "@/lib/closer/draft";
import { processInbound, processNudges } from "@/lib/closer/run";
import { mailerFromEnv } from "./mailer";

/** How often the worker looks for new research requests. */
const RESEARCH_POLL_MS = 3_000;

const QUEUES = { senderTick: "sender-tick", writerTick: "writer-tick", nudgeTick: "nudge-tick" } as const;

/** How often the Closer looks for new replies. */
const REPLY_POLL_MS = 5_000;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");

  const client = postgres(url, { max: 5 });
  const db = drizzle(client, { schema, casing: "snake_case" });
  // Bring the database up to date before anything reads it. Uses drizzle-orm
  // (a runtime dependency), so it works even when the host skips dev packages.
  await migrate(db, { migrationsFolder: "drizzle" });
  console.log("[worker] database migrations applied");
  const mailer = mailerFromEnv();
  if (!mailer) console.log("[worker] No mailbox provider connected. Approved emails will wait until one is.");

  const boss = new PgBoss(url);
  boss.on("error", (err) => console.error("[worker] queue error", err));
  await boss.start();

  await boss.createQueue(QUEUES.senderTick);
  await boss.schedule(QUEUES.senderTick, "* * * * *");
  await boss.work(QUEUES.senderTick, async () => {
    const result = await runSenderTick(db, mailer, `tick_${randomUUID()}`);
    if (result.sent || result.failed) console.log("[worker] sender tick", result);
  });

  // Researcher: poll for queued runs. Without an API key, runs stay queued
  // and start as soon as the key is added and the worker restarts.
  const apiKey = process.env.ANTHROPIC_API_KEY;
  let researchTimer: NodeJS.Timeout | undefined;
  let replyTimer: NodeJS.Timeout | undefined;
  let replyBusy: Promise<unknown> = Promise.resolve();
  let researchBusy: Promise<unknown> = Promise.resolve();
  if (apiKey) {
    const writer = anthropicWriter(apiKey);
    const strategist = anthropicStrategist(apiKey);
    let running = false;
    researchTimer = setInterval(() => {
      if (running) return;
      running = true;
      researchBusy = processResearchQueue(db, { writer, strategist })
        .then((n) => n && console.log(`[worker] research runs finished: ${n}`))
        .catch((err) => console.error("[worker] research loop error", err))
        .finally(() => (running = false));
    }, RESEARCH_POLL_MS);

    // Closer: classify and answer new replies, and draft nudges on quiet threads.
    const closer = { classifier: anthropicClassifier(apiKey), drafter: anthropicDrafter(apiKey) };
    let replying = false;
    replyTimer = setInterval(() => {
      if (replying) return;
      replying = true;
      replyBusy = processInbound(db, closer)
        .then((n) => n && console.log(`[worker] replies handled: ${n}`))
        .catch((err) => console.error("[worker] closer loop error", err))
        .finally(() => (replying = false));
    }, REPLY_POLL_MS);
    await boss.createQueue(QUEUES.nudgeTick);
    await boss.schedule(QUEUES.nudgeTick, "*/15 * * * *");
    await boss.work(QUEUES.nudgeTick, async () => {
      const n = await processNudges(db, closer);
      if (n) console.log(`[worker] nudges drafted: ${n}`);
    });

    // Writer: submit queued batches and collect finished ones every minute.
    const batches = anthropicBatchClient(apiKey);
    await boss.createQueue(QUEUES.writerTick);
    await boss.schedule(QUEUES.writerTick, "* * * * *");
    await boss.work(QUEUES.writerTick, async () => {
      const result = await processWriterQueue(db, batches);
      if (result.submitted || result.collected) console.log("[worker] writer tick", result);
    });
  } else {
    console.log("[worker] ANTHROPIC_API_KEY is not set. Research, writing and reply requests will wait in the queue.");
  }

  // Railway's health check.
  const port = Number(process.env.PORT ?? 8080);
  const server = createServer((req, res) => {
    const ok = req.url === "/health";
    res.writeHead(ok ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(ok ? { ok: true } : { error: "not found" }));
  }).listen(port, () => console.log(`[worker] up, health check on :${port}/health`));

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal}, finishing current jobs`);
    server.close();
    clearInterval(researchTimer);
    clearInterval(replyTimer);
    await Promise.all([researchBusy, replyBusy]);
    await boss.stop({ graceful: true, timeout: 30_000 });
    await client.end();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("[worker] failed to start", err);
  process.exit(1);
});
