# Decisions

Product and engineering decisions, newest last. Add a row when Om decides something; don't rewrite old rows, add a new one that replaces them.

| # | Date | Decision | Notes |
|---|------|----------|-------|
| D1 | 2026-11-06 | The web app runs on Netlify | `netlify.toml` |
| D2 | 2026-11-06 | Supabase is used as plain Postgres through Drizzle. No Supabase Auth or client library | Use the transaction pooler; prepared statements are off in `src/db/index.ts` |
| D3 | 2026-11-06 | Better Auth for sign-in | Workspaces use Better Auth's organization plugin |
| D4 | 2026-11-27 | Workspaces are Better Auth organizations; one login can belong to many | Leaves room for agency workspaces (U11) without a migration |
| D5 | 2026-11-27 | Every agent step writes one `agent_event` row | Phase 0 event tracking; feeds activation, cost per meeting and the "no send without approval" check |
| D6 | 2026-11-27 | Contact data is included in plans, up to a capped number of verified contacts | Cap set from real provider cost so data stays under about 30% of plan revenue. The brand voice rule "never say lead data is included" and the approved claims list must change before the site does |
| D7 | 2026-11-28 | The "no send without approval" rule is enforced in Postgres (check constraint, same-campaign foreign key, triggers), not only in app code | `src/db/schema/campaigns.ts`, `drizzle/0002_approved_email_is_frozen.sql` |
| D8 | 2026-11-28 | Prospect data comes from the Inbound Labs API, behind a provider interface so other sources can be added | Feeds P2 lead preview, P3 included contacts and every Prospector search. Its cost per verified contact sets the D6 cap |
| D9 | 2026-11-29 | The background worker runs on Railway | `railway.json`, `src/worker` |
| D10 | 2026-11-29 | Subscription only: Trial, Growth, Scale and yearly. No Flex pay as you go | Spend caps (U3) still apply to subscriptions |
| D11 | 2026-11-29 | Drop calls and Aircall from the site | Phase 0 site fix |
| D12 | 2026-11-29 | Customers send from their own lookalike domains by default, not a shared pool | Shapes mailbox setup and U4 sender identity |
| D13 | 2026-11-29 | Founders are the first paid segment. Agency workspaces stay in Phase 3 | Onboarding and copy aim at founders |
| D14 | 2026-11-29 | The Writer writes a full email sequence per lead on a mid-priced model (Claude Sonnet 5.5), not a segment template | Batch API at half price, profile cached, thinking off. `src/lib/writer` |
| D15 | 2026-11-30 | `docs/plan/reply-followup-playbook.md` is the source of truth for how the Closer, Writer, Strategist and Sender write, follow up and qualify | Om's playbook. Ideas only, nothing copied from its source course. Code rules in `src/lib/playbook` follow it |
| D16 | 2026-11-30 | The Closer may auto-send replies, as the playbook says: only on campaigns whose owner opted in, confidence 0.85 or more, and never on pricing negotiation, legal, security, contract or complaint topics | The opt-in is stored as an approval record and every auto-sent reply points to it, so the "nothing sends without an approval record" rule still holds. Built with the Closer (P8) |

## Open

| Question | Recommendation | Built as |
|----------|----------------|----------|
| What happens when a workspace uses up its plan? | Top-up packs the owner buys with a click, up to a monthly cap they set (default $0). Never auto-upgrade | Built that way; pausing at the limit is the default while the cap is $0 |
| Included contacts per plan and contact pack price | Set from the Inbound Labs cost per verified contact so data stays under about 30% of revenue (D6) | Provisional: Trial 100, Growth 1,000, Scale 5,000; no contact packs |
| Email top-up pack price | 1,000 emails for $30, Growth's price per email | Provisional |
