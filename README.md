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

## Layout

```
src/app/(auth)      sign-in and sign-up
src/app/app         the signed-in app
src/app/api         Better Auth handler, health check
src/db/schema       Drizzle tables (auth, workspaces, agent events, campaigns, approvals)
src/lib/campaigns   approval ledger: approve, remove, pause, queue for the Sender
src/lib/events      agent step tracking
src/lib/imports     CSV lead import (P9)
src/lib/sender      the Sender tick: sends approved, queued emails
src/worker          the always-on worker process (Railway)
drizzle/            generated SQL migrations, committed
test/               test helpers
```

## The worker

`npm run worker` starts the job queue (pg-boss, in the `pgboss` schema of the same database) and runs the Sender every minute. On Railway, `railway.json` sets the start command and a `/health` check. Give the worker a session connection string (Supabase port 5432), not the transaction pooler.

The Sender only sends what the approval ledger has queued. Until a mailbox provider is connected (`src/worker/mailer.ts`), approved emails wait.

The worker also runs the Writer every minute (submitting and collecting Message Batches, `src/lib/writer`) and checks for research requests every 3 seconds and runs the Researcher (`src/lib/research`). It needs `ANTHROPIC_API_KEY`; without it, requests stay queued and start once the key is set and the worker restarts. A run stuck in "running" for 10 minutes goes back in the queue, and fails after 3 tries.

## The playbook

`src/lib/playbook` holds how the Strategist picks segments and how the Writer writes, in plain words, plus the checks every email must pass. Change it there and every new campaign follows.

## Recording agent steps

Every agent step writes one row to `agent_event`. Wrap the step:

```ts
await withAgentStep(db, { workspaceId, runId, agent: "prospector", step: "contacts.verify" }, async () => {
  const verified = await verifyContacts(list);
  return { value: verified, count: verified.length };
});
```

It records success with the duration, or failure with the error, and rethrows. Keep contact data and secrets out of `metadata`.
