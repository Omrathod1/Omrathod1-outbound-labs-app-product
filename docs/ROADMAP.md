# Build roadmap

How the phases in [plan/product-plan-explee.md](plan/product-plan-explee.md) turn into engineering work. The plan sets the what and the dates; this file tracks the order we build in and what's done. Update it in the same PR as the work.

Dates are the plan's targets from 1 December 2026.

## Phase 0: clean up and foundations (1 to 14 Dec 2026)

| Work | Status |
|------|--------|
| App scaffold: Next.js on Netlify, Supabase Postgres via Drizzle, Better Auth, workspaces | In review (this PR) |
| Event tracking for every agent step (`agent_event` table, `trackAgentStep`, `withAgentStep`) | In review (this PR) |
| CI: lint, typecheck, tests, migration drift check, build | In review (this PR) |
| Fix the 5 site claims (rating and user count, calls and Aircall dropped per D11, "2 months free", WhatsApp approvals, Inbound Labs wording) | Blocked: website code isn't in this repo |
| Pricing: contact data included up to a cap (D6). Set the cap from provider cost per verified contact | Waiting on cost figures |
| Pricing: subscription only, no Flex (D10) | Decided |
| Worker host: Railway (D9) | Decided |
| Deploy: Netlify site, Supabase project, environment variables | Next |

Exit test: every public claim matches the approved list in [brand/brand-voice.md](brand/brand-voice.md).

## Phase 1: parity core (15 Dec 2026 to 7 Feb 2027)

Exit test: a new user goes from URL to approved first campaign in under 15 minutes.

Suggested build order, each its own PR:

1. **Approval ledger and U1.** Done, in review. Campaign, lead, email and approval tables. The database refuses to queue or send an email without an approval from the same campaign, freezes approved text, and keeps approvals append-only. Approve, remove lead or email, pause and resume in the app. Approval by email and Slack come with those integrations.
2. **Background worker.** Done, in review. pg-boss queue on the same Postgres, a worker process for Railway (D9), and the Sender tick every minute: it sends only approved emails, follow-ups after the campaign's wait, within the daily limit. Waits for a mailbox provider.
3. **P1 one-field start.** Done, in review. Paste a URL, or answer 3 questions if there's no website. The worker reads the homepage and up to 4 same-site pages (pricing, about, customers and similar; private addresses blocked), then Claude writes the business profile. Every offer, price, proof point and differentiator carries the page it came from; claims without a page we read are cut, which sets up the U2 claim check. Runs wait in the queue until `ANTHROPIC_API_KEY` is set on the worker.
3b. **Strategist segments.** Done, in review. After research, the Strategist (top model, once per profile) proposes 3 to 5 segments with pains, buying triggers, who to skip, decision-maker and champion titles, size and region filters, language, and a fit score out of 100 built from four parts (problem 40, proof 25, reach 20, budget 15). Campaigns pick a segment and the Writer writes to it. How agents choose segments and write lives in one reviewable file, `src/lib/playbook`, and every email is checked against it (no generic openers, hype, spam phrases, links or exclamation marks; word limits) before it becomes a draft. Follow-ups reuse the first subject and are sent as replies.
4. **P2 free lead preview.** Segments with fit scores and 10 sample decision makers from the Inbound Labs API, before signup and with no card.
5. **P3 contact data from the Inbound Labs API (D8).** A provider interface with Inbound Labs as the first provider: company and people search, email verification, per-contact metering against each plan's included count (D6). Needs the API docs and a key.
6. **P9 CSV import.** Done, in review. Up to 30,000 rows or 5 MB into a draft campaign. Every row not imported is listed with its reason and can be downloaded.
7. **P6 languages and the Writer.** Done, in review. A full sequence per lead (1 to 3 emails) written in one of 32 languages on Claude Sonnet 5.5 through the Message Batches API (half price), with thinking off, low effort and the business profile cached across leads (D14). Every answer is checked (count, no placeholders, no links) before it becomes a draft; when all batches finish, the campaign goes to approval. Each batch logs its cost; over-budget workspaces are held for staff on the cost page. Language is per campaign for now; per segment comes with the Strategist.
8. **U3 spend caps.** Mostly done, in review. Plans with included emails and contacts (`src/lib/billing/plans.ts`), usage per period, the Sender stops at the plan limit, a charge preview on the approval page, a running total in the header, and a plan and usage page with an owner-set monthly top-up cap (default $0). Top-ups are recorded as pending and count only once paid. Still to do: Stripe for paying, upgrading and one-click cancel, plus contact counts and contact pack prices once the Inbound Labs cost per contact is known. Cost from day one: every step's provider cost feeds a staff cost page (`/app/admin/costs`, `ADMIN_EMAILS`) with a budget of 30% of plan price per workspace, and the Researcher is limited to 5 runs a day.
8b. **Writer quality test set.** Done, in review. 20 cases across 8 businesses and 5 languages, scored by the playbook checks plus a reviewer model (relevance, honesty, ask, tone, language, follow-ups, and a per-case watch-for). `npm run eval:writer` shows the cost first. Next: run it once `ANTHROPIC_API_KEY` exists and tune the playbook and Writer prompt until at least 18 of 20 pass, then go live.
8c. **Reply and follow-up playbook (D15), first part.** Done, in review. [plan/reply-followup-playbook.md](plan/reply-followup-playbook.md) is in the repo. The Writer opens plainly when there's no verified signal, and the checks block made-up activity, scarcity, pressure, guilt, apologies and empty follow-ups, with a failing sample per rule. Cold follow-ups send on day 1, 6 and 10 (`campaign.follow_up_waits`). The Strategist tags each segment's buyer awareness and the Writer opens to match.
9. **P8 replies and booking.** Closer answers, proposes times and books into Google or Outlook calendars. Built to playbook sections 2 to 5 and 11: three-beat replies under about 80 words, tone matching, the 12 reply classes with actions and confidence, one-click reclassify, qualification one question at a time, stop the sequence on any inbound message, stalled-thread nudges (+1, +2, +4, +7 business days, then one revival after about 90 days with a new reason). Reply test set per section 12 (`evals/replies`, at least 300 labelled replies, gates on class accuracy and unsubscribe and complaint recall). Auto-send per D16: owner opt-in per campaign, stored as an approval record, 0.85 confidence or more, never on human-only topics.

## Phase 2: trust upgrade (8 Feb to 31 Mar 2027)

Playbook items waiting for data: real signals on the first line with `signal_used` (section 8), lead tiers and tier-first sending (7), buyer phrases from real sources (9), and the public intent finder (8). Then U2 claim check, U4 sender identity per market, U5 language QA, U8 reply labels, U9 meeting brief, P7 budget follows results, P11 HubSpot app, U12 two-way CRM sync.

Exit test: early-access users book meetings; reply-label precision checked on a sample.

## Phase 3: reach and scale (April to May 2027)

U6 email, LinkedIn and visitors in one flow, U7 signals, U10 no-show recovery, U11 agency workspaces, P4 local-business data, P5 market explorer, P10 public API, U13 MCP server, U14 weekly memo, P12 regional data pages.

Exit test: leave early access and publish the Explee comparison page.
