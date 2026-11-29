# Reply and follow-up playbook

> **In this repo:** `PLAN.md` means [product-plan-explee.md](product-plan-explee.md), and `campaign_leads` is the `lead` table. Calls stay dropped (D11). What is already built from this file, and what waits for the Closer (P8), is tracked in [../ROADMAP.md](../ROADMAP.md). The code version of these rules lives in `src/lib/playbook`; change both together.

Companion to `PLAN.md` (sections 6.2–6.6). It tells the Closer, Writer, Strategist, Prospector and Sender
how to write replies, follow up, qualify and prioritise. Build it into prompts, schemas and tests; keep this
file as the source of truth when prompts change.

Origin: ideas distilled from a paid LinkedIn-outreach course (a Notion doc the user shared, 129,000
characters) and rewritten for our product. **Nothing here is copied from it.** Do not paste its scripts,
prompts or templates into the product, the repo or the website; write our own. Several of its tactics are
deliberately left out (section 10).

Applies to email first. LinkedIn and call steps follow the same rules but stay manual tasks by default
(`PLAN.md` section 9).

---

## 1. Principles

1. **One honest message, one small next step.** Every message asks for exactly one easy thing: a reply, a
   yes/no, a time. We sell the next step, not the whole deal.
2. **Real or absent.** Every fact about the prospect, the sender or a customer comes from a stored source with
   a URL and a date. If we do not have it, we do not say it. No invented anecdotes, results, scarcity or
   familiarity.
3. **Sound like the person.** Short, plain, specific. Match the prospect's tone and length.
4. **Speed inside the guardrails.** Reply quickly, but never skip an approval, a stop rule or a human-only topic
   to be fast.
5. **Stop means stop.** A reply anywhere, an unsubscribe, a complaint or a bounce ends the sequence at once.
6. **Confidence is visible.** Every automated decision shows its reason and confidence; low confidence goes to
   a person.

---

## 2. Reply structure (Closer)

Every drafted reply follows three beats, in this order, in under about 80 words:

1. **Acknowledge** what they actually said, in their words (one short sentence; no flattery).
2. **Add one useful thing**: a fact, a short answer, a relevant example, or a clarification. It must be true
   and sourced (our public product facts, the prospect's own site, or a stored signal).
3. **Ask one question or propose one next step**: a time, a yes/no, or a single qualifying question.

Rules:
- Talk less than they do. If they wrote two lines, reply in two or three.
- No apologies for existing ("sorry to bother you"), no hedging openers ("would you mind if"), no filler
  enthusiasm. Be direct, not pushy.
- Answer their question before asking ours. If we cannot answer it from approved facts, say a person will reply
  and route to a human.
- One link at most, only when they asked for something we can link (a booking link, a pricing page).
- Never restate our whole pitch in a reply.

Example (interested reply, tone: casual):
> Them: "sure, tell me more, how does this actually work?"
> Us: "Happy to. It reads your site, proposes a few campaigns, and nothing sends until you approve it. Are you
> sending outbound today, or starting from scratch?"

---

## 3. Tone matching

Before drafting, classify the prospect's last message on four dimensions and write to match. Store the result
on the draft (`tone`) so a reviewer can see it.

| Dimension | Values | What we do |
| --- | --- | --- |
| Length | terse / normal / detailed | Reply in about the same length (never longer than 2x) |
| Formality | casual / neutral / formal | Greeting, contractions and sign-off follow theirs |
| Energy | flat / warm / high | Match, one notch lower; no exclamation marks unless they used them |
| Stance | friendly / direct / sceptical / busy | See below |

Stance handling:
- **Friendly:** warm and brief; thank them for the specific thing they said.
- **Direct / transactional** ("what does it cost?"): answer in the first sentence, then ask one question.
- **Sceptical** ("everyone says this"): agree there is a lot of noise, offer one concrete, checkable thing
  (a public page, a worked example), do not argue.
- **Busy / terse:** two sentences, a yes/no question, offer to pick it up later.

Do not copy their typos, slang or emojis beyond one matching emoji if they used several. Never mimic a dialect
or pretend to be local.

Test pairs (use in evals; the expected reply must match the stance and stay under the length cap):

| Their message | Expected shape |
| --- | --- |
| "hey saw your note. whats the pricing like" | casual, answer first (trial 750 emails free, then $149), one question |
| "Good afternoon. Please send details of your service and references." | formal; short answer; offer a call; no invented references |
| "Not sure this stuff works tbh" | sceptical stance: agree about noise, offer a verifiable example, no pressure |
| "busy this week" | terse; ask for a better time; no pitch |
| "LOVE this!! can we talk tomorrow??" | warm, high energy one notch lower; propose two real slots |

---

## 4. Reply classes and actions (Closer)

Classifier output (JSON schema, Claude Haiku, structured output):

```json
{
  "class": "interested | question | objection | not_now | wrong_person | referral | unsubscribe | out_of_office | bounce | auto_reply | complaint | other",
  "confidence": 0.0,
  "reason": "one sentence quoting or paraphrasing the evidence",
  "topics": ["pricing", "legal", "security", "contract", "competitor", "timing", "other"],
  "tone": { "length": "terse", "formality": "casual", "energy": "warm", "stance": "friendly" },
  "entities": { "proposed_times": [], "return_date": null, "referred_person": null }
}
```

| Class | Action | Human needed? |
| --- | --- | --- |
| interested / question | Draft reply (section 2) offering 2–3 real calendar slots or a booking link | Auto-send only if campaign auto-reply is on AND confidence ≥ 0.85 AND topics contain none of pricing-negotiation, legal, security, contract, complaint |
| objection | Acknowledge, one honest counterpoint or example, ask permission to send one resource | Draft only; a person approves |
| not_now | Thank them, ask when to come back, create a task and schedule one note at that date | Auto if confidence ≥ 0.85 |
| out_of_office | Pause the sequence, resume after the return date (+1 working day) | No |
| wrong_person / referral | Thank them; create the referred person as a new lead (needs approval); never contact the referrer again | Approval for the new lead |
| unsubscribe | Suppress immediately, no reply | No (notify) |
| complaint / angry | Suppress, no reply, alert the workspace owner, pause the mailbox if repeated | Yes |
| bounce | Handled by the Sender (suppress, mark lead bounced) | No |
| auto_reply / other / low confidence | Queue for a person with the suggested draft | Yes |

Always stop the rest of the sequence for that contact the moment any inbound message arrives, and for the
whole company domain when the workspace setting says so.

Corrections: a person can reclassify in one click. Store `corrected_class`; use corrections as new eval cases
and few-shot examples (workspace-scoped, never shared across workspaces).

---

## 5. Qualification flow (Closer, after an interested reply)

Goal: decide whether a call is worth both sides' time, and book it. Ask one question per message, in this
order, skipping any already answered:

1. **Current approach:** how are they doing outbound today, and how is it going?
2. **Goal:** what would a good result look like in the next quarter?
3. **Obstacle:** what has got in the way?
4. **Fit check:** team size, who owns the decision, rough timing.
5. **Next step:** propose a call (two real slots or the booking link).

Rules:
- Mirror their answer in one short clause before the next question ("so mostly founder-led, and it stalls
  when you are busy").
- Never more than three questions before offering a call.
- If they ask for a call earlier, book it; qualification is not a gate to a human.
- Stop qualifying if they signal they are not a fit (wrong size, wrong need) and say so politely.

---

## 6. Follow-up cadence (Sender, Closer)

### 6.1 Cold sequence (no reply yet): default 4 steps

| Step | When | Channel | Purpose |
| --- | --- | --- | --- |
| 1 | Day 1 | Email | Reason to reach out + one question |
| 2 | Day 3 | LinkedIn task (manual) | Connection or short note, only if the user keeps LinkedIn steps |
| 3 | Day 6 | Email, same thread | One new fact or example, not "just checking in" |
| 4 | Day 10 | Email, same thread | Short last note with an easy way to say no |

Each follow-up adds something new (a different signal, a relevant example, a shorter question). Max 6 steps
configurable; default 4. Sending windows and limits as in `PLAN.md` 6.5.

### 6.2 Stalled conversation (they replied, then went quiet)

Nudge up to four times, then stop: **+1 day, +2 days, +4 days, +7 days** after their last message (business
days, recipient's time zone). The fourth is a closing note giving them an easy exit:

- Steps 1–3: one short, new, useful line plus the same small question, never "bumping this".
- Step 4 (closing): say we will stop here, say they can reply any time, and (optionally) ask if a later date
  suits. No guilt, no jokes about being ignored.

After step 4 the thread is `dormant`. **Revive once, after about 90 days**, with a new real reason (new
signal, new feature, a relevant event). If that gets no reply, it is closed for good. A new reason is
required: never revive with "any update?".

Fast conversations: if they were replying within the hour on a chat-style channel (LinkedIn task, WhatsApp,
SMS where enabled), the first nudge can be after 30–60 minutes the same day. For email, the first nudge is the
next morning at the earliest.

### 6.3 Rules for every follow-up
- Same thread and same sender mailbox.
- Check the stop rules first (reply anywhere, unsubscribe, bounce, meeting booked, company replied, mailbox
  paused, suppression).
- Never fake personal events ("just back from a walk"). A follow-up may say something true about timing
  ("sending this before the week starts") but not invent activity.
- Count every follow-up toward the plan's email usage.

---

## 7. Lead tiers and priority (Prospector, Sender, Visitors)

| Tier | Meaning | Examples | Treatment |
| --- | --- | --- | --- |
| 1 | They raised their hand | Inbound form, replied to a CTA, asked for a demo | Human or Closer replies within the hour; no cold sequence |
| 2 | Intent signals | Visited pricing (visitor script), engaged with our content, replied before, accepted a connection | Front of the send queue; message references the real signal; shorter sequence |
| 3 | Cold, matched by criteria | Fits the ICP, no signal yet | Standard sequence; lower daily share of sends |

Implementation:
- Add `tier` (1–3) and `tier_reason` to `campaign_leads`.
- The Sender orders due sends by tier, then by fit score, then by age.
- Tier 2 sources: visitor sessions (company level), prior replies, CRM activity, public posts (section 8).
- Report reply rate and meetings by tier so the user sees where results come from.

---

## 8. Signals and reasons to reach out (Writer, Prospector)

A first line must start from a **real, current, public fact** about the person or company, with its source
stored on the draft (`signal_used`: type, text, url, date). Allowed signal types, best first:

1. They asked publicly for help we provide (a post or comment saying they need this), dated within 30 days.
2. Hiring for the role our product replaces or supports (a live job post).
3. Funding, launch, new market or new office announced in the last 90 days.
4. Leadership change in the relevant function.
5. Their own published content or product page that shows the problem (a pricing change, a case study, a
   careers page).
6. Technology they use that our product complements (from the provider's data).
7. A genuine shared fact (same event attended, same community) **only when verified**.

Rules:
- Skip the signal rather than stretch it. No signal means a plain, honest, short opener tied to the ICP
  ("you sell X to Y, and we help teams like that do Z"), never a fake compliment.
- No claims we cannot source about their results, feelings or problems. Say what we saw, not what we assume.
- No personal-life details unless the person published them for professional reasons and it is directly
  relevant (and then only with care; default is not to use them).
- Reject any draft whose first line has no `signal_used` unless it is the plain ICP opener.

Prospector addition: a **public intent finder**. Search for people who publicly ask for help in our category
(communities, forums, public posts via a search API, not by scraping logged-in sites). Keep a lead only if it
has a real name, a company, a role, a specific need, a public post URL and a date. Respect each platform's
terms; use an official API or search provider. Store the source and show it to the user.

---

## 9. Strategist and Researcher additions

- **Awareness level per campaign.** Tag each proposed campaign with the buyer's likely awareness: unaware,
  problem-aware, solution-aware, product-aware, most aware. The angle changes with it:
  - unaware / problem-aware: lead with the problem and a question, no product pitch;
  - solution-aware: lead with how this approach differs from the alternatives they know;
  - product-aware: lead with proof, pricing clarity and risk removal;
  - most aware: lead with the offer and the next step.
- **Buyer language from real sources.** For each campaign, gather 5–10 real phrases buyers use about the
  problem from review sites, forum threads and public posts. Store each with its URL. Use them to shape angles
  and subject lines. Never invent buyer quotes.
- **Frustrations with current options.** Summarise, from real sources, why the options they tried fall short.
  Show the sources in the campaign card.
- **Offers framing (for our own pricing and trials).** A free offer must say why it is free; a trial must
  reach the first "aha" quickly; lead with credits rather than discounts (the user's standing preference).
  Keep prices and plans plain and honest: no decoy tiers designed to mislead.

---

## 10. Hard prohibitions (also tests)

Reject, in drafts and in prompts, anything that:
- invents personal activities or situations ("just got out of the sauna", "typing from a taxi");
- invents customers, results, numbers or quotes ("helped a client close $50k") or reuses a real customer's
  result without permission and a source;
- invents scarcity, deadlines, spots left, price rises or bonus values;
- guilt-trips or mocks a non-responder ("you are winning the flakiest follow-up award");
- pressures ("don't let them escape", "last chance" when it is not);
- hides that it is automated when asked directly (if asked "is this a bot?", a person must answer);
- splits one message into several to game notifications;
- asks for or uses private or sensitive personal data;
- uses LinkedIn automation tools without the explicit workspace flag and the terms warning.

Tests: for each prohibition, a failing sample draft that must be blocked by the moderation pass.

---

## 11. Prompts (starting points)

System prompt core for the reply drafter (Claude Sonnet):

```
You write replies for a sales team to prospects who answered a cold email. Use only the facts in
<facts> and <thread>. If a fact is not there, do not state it. Follow this shape: acknowledge what they said
in their words, add one useful true point, ask one question or propose one next step. Match their length and
tone: {tone}. Keep it under 80 words, plain text, no links unless <allowed_links> has one, no exclamation
marks unless they used them. Never invent personal details, results, deadlines or scarcity. If they ask
something <facts> cannot answer, say a teammate will follow up and set needs_human=true. Return JSON:
{ "reply": string, "needs_human": boolean, "reason": string, "facts_used": string[] }.
```

Classifier prompt: give the schema in section 4, the last two messages of the thread, the campaign context, and
five few-shot examples per class from the workspace's corrected replies (plus our seed set). Ask for the reason
first, then the class, then the confidence.

Writer first-line prompt: input is the contact, company profile, the single best signal (with URL and date) and
the campaign angle; output one sentence under 25 words that states the signal plainly and connects it to the
problem; return `null` if the signal is older than 90 days, or unverifiable, or the connection is a stretch.

---

## 12. Evals

Create `evals/replies/` with at least 300 labelled replies (seed with 100 we write, add real corrected ones
from the beta). Metrics and gates:

- Class accuracy ≥ 92% overall and ≥ 90% on each class; unsubscribe and complaint recall ≥ 99%.
- 0 auto-sent replies on human-only topics (pricing negotiation, legal, security, contract, complaint).
- Reply drafts: human score ≥ 4/5 on accuracy, tone match and brevity; 0 invented facts across 100 drafts
  (checked by comparing `facts_used` against the supplied facts).
- Follow-up scheduler: property tests that no sequence sends after a stop event, that stalled threads never
  exceed 4 nudges, that revival happens at most once, and that all sends fall in the recipient's window.
- Prohibition tests (section 10): 100% blocked.

Seed cases to write first (expected class → action):

| Message | Class | Action |
| --- | --- | --- |
| "Sounds interesting, how much is it?" | interested | Draft with real pricing; human not required |
| "Send me your pricing and a discount for 3 seats" | question | Human (pricing negotiation) |
| "Out until the 18th, back Monday" | out_of_office | Resume after 18th + 1 working day |
| "Not me, talk to Priya in sales" | referral | Create Priya as a lead (approval) |
| "Stop emailing me." | unsubscribe | Suppress, no reply |
| "This is spam, I will report you" | complaint | Suppress, alert owner |
| "We use Outreach already" | objection | Draft; human approves |
| "Maybe next quarter" | not_now | Task + one note at the date |
| "Can you sign our DPA?" | question | Human (legal) |
| "Is this an AI?" | question | Human must answer |

---

## 13. Metrics (dashboard)

Per campaign and per tier: sent, delivered, bounce %, reply %, positive reply %, meetings booked, meetings
held, show rate, opportunities, cost per held meeting, cost per opportunity. Per Closer: classification
accuracy (from corrections), auto-reply rate, human-handled rate, time to first reply. Review weekly during the
beta; change prompts only with an eval run attached to the change.

---

## 14. Where it plugs into the plan

| Plan section | Change |
| --- | --- |
| 6.2 Strategist | Awareness level and real buyer language (section 9) |
| 6.3 Prospector | Tiers (7) and the public intent finder (8) |
| 6.4 Writer | Signal rules and prohibitions (8, 10), first-line prompt (11) |
| 6.5 Sender | Tier ordering, stalled-thread and revival rules (6, 7) |
| 6.6 Closer | Reply structure, tone, classes, qualification (2–5), schemas (4, 11) |
| 13 Testing | Reply evals and prohibition tests (12) |
| 11 Screens | Show tone, signal, confidence and reason on every draft and classification |
