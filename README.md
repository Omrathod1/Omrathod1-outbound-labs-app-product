# Outbound Labs app

The product app for Outbound Labs: six AI agents find a company's buyers, write and send cold email, and book meetings, with a person approving every campaign.

Read [docs/](docs/README.md) first. The plan says what to build, the brand docs say how it looks and sounds, and [docs/ROADMAP.md](docs/ROADMAP.md) tracks the build order.

## Stack

- Next.js 16 (App Router, Cache Components) on Netlify
- Postgres on Supabase, through Drizzle ORM (`src/db`)
- Better Auth for sign-in and workspaces (`src/lib/auth*.ts`)
- Tailwind CSS 4 with the brand tokens (`src/app/globals.css`)
- Vitest, with an in-memory Postgres (PGlite) so tests need no database

## Run it locally

You need Node 22 and a Postgres database.

```bash
cp .env.example .env.local   # then fill in the values
npm install
npm run db:migrate           # applies ./drizzle to DATABASE_URL
npm run dev
```

Open http://localhost:3000. Signed-out visitors go to `/sign-in`; after sign-up you name a workspace and land on `/app`.

## Scripts

| Script | What it does |
|--------|--------------|
| `npm run dev` | Dev server |
| `npm run build` | Production build |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `npm test` | Unit and database tests (PGlite, no setup) |
| `npm run db:generate` | Write a migration after changing `src/db/schema` |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` |
| `npm run worker` | The background worker: job queue, the Sender tick and research runs (runs on Railway) |
| `npm run eval:writer` | The Writer quality test set. Shows the cost and spends nothing without `--yes` |
| `npm run eval:replies` | The Closer reply test set. Shows the cost and spends nothing without `--yes` |

## Layout

```
src/app/(auth)      sign-in and sign-up
src/app/app         the signed-in app
src/app/api         Better Auth handler, health check
src/db/schema       Drizzle tables (auth, workspaces, agent events, campaigns, approvals)
src/lib/campaigns   approval ledger: approve, remove, pause, queue for the Sender
src/lib/events      agent step tracking
src/lib/imports     CSV lead import (P9)
src/lib/sender      the Sender tick: sends approved, queued emails and replies
src/lib/closer      the Closer: classify replies, draft answers and nudges, send rules
src/worker          the always-on worker process (Railway)
drizzle/            generated SQL migrations, committed
test/               test helpers
evals/writer        the Writer quality test set: 20 cases, scorer, runner
evals/replies       the Closer reply test set: 30 labelled replies, gates, runner
```

## The worker

`npm run worker` starts the job queue (pg-boss, in the `pgboss` schema of the same database) and runs the Sender every minute. On Railway, `railway.json` sets the start command and a `/health` check. Give the worker a session connection string (Supabase port 5432), not the transaction pooler. On start it applies any new migrations from `drizzle/` itself, so Railway needs no pre-deploy command.

The Sender only sends what the approval ledger has queued. Until a mailbox provider is connected (`src/worker/mailer.ts`), approved emails wait.

The worker also runs the Writer every minute (submitting and collecting Message Batches, `src/lib/writer`) and checks for research requests every 3 seconds and runs the Researcher (`src/lib/research`). It needs `ANTHROPIC_API_KEY`; without it, requests stay queued and start once the key is set and the worker restarts. A run stuck in "running" for 10 minutes goes back in the queue, and fails after 3 tries.

## The Closer

When a reply arrives (`recordInbound`, called by the mailbox provider's webhook once one is chosen), the lead's sequence stops. The worker checks for new replies every 5 seconds: Claude Haiku classifies each one, and the Closer suppresses, pauses, stops colleagues at the same company, opens a task or drafts an answer with Claude Sonnet, as `src/lib/closer/policy.ts` says. A draft sends on its own only when the campaign owner turned on auto-replies and the reply is safe to answer (see the roadmap); everything else waits on the Replies page (`/app/replies`). Nudges for quiet threads are drafted every 15 minutes and always need approval. Approved replies go out with the Sender's next tick, in the same thread.

`evals/replies` checks the classifier and drafter. `npm run eval:replies` lists the cases and cost; `--yes` runs them and writes a report to `evals/replies/reports/`.

## The playbook

`src/lib/playbook` holds how the Strategist picks segments and how the Writer writes, in plain words, plus the checks every email must pass. Change it there and every new campaign follows.

## The quality test set

`evals/writer` has 20 leads across 8 made-up businesses in 5 languages, each chosen to test something an SDR gets wrong: no first name, a business with no proof, a title that isn't the buyer, a 3-email sequence, formal German or Japanese. `npm run eval:writer` lists them with the estimated cost (about $1.60 for all 20) and spends nothing. With `--yes` and `ANTHROPIC_API_KEY` set, it writes each sequence with the production Writer settings, runs the playbook checks, then has a reviewer model grade relevance, honesty, the ask, tone, language and follow-ups. A case passes when it clears the checks, invents nothing, gets its watch-for right, and averages 4 out of 5 with nothing under 3. The report goes to `evals/writer/reports/`. Run it before and after any change to the playbook or the Writer prompt, and keep the change only if the pass count holds or rises. It isn't part of CI because it costs money; the scorer itself is tested.

## Recording agent steps

Every agent step writes one row to `agent_event`. Wrap the step:

```ts
await withAgentStep(db, { workspaceId, runId, agent: "prospector", step: "contacts.verify" }, async () => {
  const verified = await verifyContacts(list);
  return { value: verified, count: verified.length };
});
```

It records success with the duration, or failure with the error, and rethrows. Keep contact data and secrets out of `metadata`.
