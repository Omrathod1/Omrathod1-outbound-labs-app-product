// What a workspace has used and has left, the charge preview before a
// batch, and our own cost guard. Pure reads, except the explicit writers at
// the bottom.
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { agentEvent, emailMessage, organization, replyMessage, topUp, usageEvent, workspaceBilling, type UsageKind } from "@/db/schema";
import type { EventDb } from "@/lib/events/track";
import { COST_TARGET_SHARE, PLANS_BY_ID, TOP_UP_PACKS, TRIAL_COST_BUDGET_MICROS, type Plan } from "./plans";

export type Period = { start: Date; end: Date | null };
type Billing = typeof workspaceBilling.$inferSelect;

function addMonths(d: Date, n: number) {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

/** The usage period containing `now`: whole months from the anchor, or forever for a trial. */
export function currentPeriod(anchor: Date, plan: Plan, now: Date): Period {
  if (!plan.resets) return { start: anchor, end: null };
  let months = (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + now.getUTCMonth() - anchor.getUTCMonth();
  if (addMonths(anchor, months) > now) months--;
  months = Math.max(months, 0);
  return { start: addMonths(anchor, months), end: addMonths(anchor, months + 1) };
}

/** The workspace's billing row, created as a trial the first time it's needed. */
export async function getBilling(db: EventDb, workspaceId: string): Promise<Billing> {
  // The trial starts when the workspace was created, so nothing used before
  // this row existed falls outside the period.
  await db
    .insert(workspaceBilling)
    .select(
      db
        .select({
          workspaceId: organization.id,
          plan: sql`'trial'::plan`.as("plan"),
          interval: sql`'month'::billing_interval`.as("interval"),
          status: sql`'trialing'::billing_status`.as("status"),
          periodAnchor: organization.createdAt,
          topUpCapCents: sql`0`.as("top_up_cap_cents"),
          stripeCustomerId: sql`null`.as("stripe_customer_id"),
          stripeSubscriptionId: sql`null`.as("stripe_subscription_id"),
          createdAt: sql`now()`.as("created_at"),
          updatedAt: sql`now()`.as("updated_at"),
        })
        .from(organization)
        .where(eq(organization.id, workspaceId)),
    )
    .onConflictDoNothing();
  const [row] = await db.select().from(workspaceBilling).where(eq(workspaceBilling.workspaceId, workspaceId));
  return row;
}

export type Allowance = { included: number; topUps: number; used: number; remaining: number };
export type UsageSummary = {
  plan: Plan;
  billing: Billing;
  period: Period;
  email: Allowance;
  contact: Allowance;
  topUpSpentCents: number;
};

function inPeriod(column: typeof emailMessage.sentAt | typeof replyMessage.sentAt | typeof usageEvent.occurredAt, p: Period) {
  return p.end ? and(gte(column, p.start), lt(column, p.end)) : gte(column, p.start);
}

export async function getUsage(db: EventDb, workspaceId: string, now = new Date()): Promise<UsageSummary> {
  const billing = await getBilling(db, workspaceId);
  const plan = PLANS_BY_ID[billing.plan];
  const period = currentPeriod(billing.periodAnchor, plan, now);

  const [[sent], [replies], contacts, packs] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(emailMessage)
      .where(and(eq(emailMessage.workspaceId, workspaceId), eq(emailMessage.status, "sent"), inPeriod(emailMessage.sentAt, period))),
    // Replies and nudges from the Closer count as emails too (playbook 6.3).
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(replyMessage)
      .where(and(eq(replyMessage.workspaceId, workspaceId), eq(replyMessage.status, "sent"), inPeriod(replyMessage.sentAt, period))),
    db
      .select({ n: sql<number>`coalesce(sum(${usageEvent.quantity}), 0)::int` })
      .from(usageEvent)
      .where(and(eq(usageEvent.workspaceId, workspaceId), eq(usageEvent.kind, "contact"), inPeriod(usageEvent.occurredAt, period))),
    db
      .select({
        kind: topUp.kind,
        quantity: sql<number>`coalesce(sum(${topUp.quantity}) filter (where ${topUp.status} = 'paid'), 0)::int`,
        cents: sql<number>`coalesce(sum(${topUp.priceCents}) filter (where ${topUp.status} <> 'failed'), 0)::int`,
      })
      .from(topUp)
      .where(and(eq(topUp.workspaceId, workspaceId), eq(topUp.periodStart, period.start)))
      .groupBy(topUp.kind),
  ]);

  const allowance = (kind: UsageKind, used: number): Allowance => {
    const included = plan.included[kind];
    const topUps = packs.find((p) => p.kind === kind)?.quantity ?? 0;
    return { included, topUps, used, remaining: Math.max(included + topUps - used, 0) };
  };
  return {
    plan,
    billing,
    period,
    email: allowance("email", sent.n + replies.n),
    contact: allowance("contact", contacts[0].n),
    topUpSpentCents: packs.reduce((s, p) => s + p.cents, 0),
  };
}

export type BatchPreview = {
  kind: UsageKind;
  needed: number;
  remaining: number;
  /** How many won't go until the owner tops up or upgrades. 0 means it all fits. */
  short: number;
  /** Packs that would cover the shortfall, and whether they fit under the owner's cap. */
  packsNeeded: number;
  packCostCents: number;
  fitsTopUpCap: boolean;
};

/** The charge preview shown before a batch: what it uses, and what it would cost beyond the plan. */
export function previewBatch(usage: UsageSummary, kind: UsageKind, needed: number): BatchPreview {
  const remaining = usage[kind].remaining;
  const short = Math.max(needed - remaining, 0);
  const pack = TOP_UP_PACKS[kind];
  const packsNeeded = short > 0 && pack ? Math.ceil(short / pack.quantity) : 0;
  const packCostCents = pack ? packsNeeded * pack.priceCents : 0;
  return {
    kind,
    needed,
    remaining,
    short,
    packsNeeded,
    packCostCents,
    fitsTopUpCap: short === 0 || (pack !== null && usage.topUpSpentCents + packCostCents <= usage.billing.topUpCapCents),
  };
}

export class BillingError extends Error {}

/**
 * Record a top-up the owner clicked. It must fit under their cap, and it
 * stays pending until the payment provider confirms it; only paid packs
 * add to the allowance.
 */
export async function requestTopUp(
  db: EventDb,
  { workspaceId, userId, kind, now = new Date() }: { workspaceId: string; userId: string; kind: UsageKind; now?: Date },
) {
  const pack = TOP_UP_PACKS[kind];
  if (!pack) throw new BillingError("Contact top-ups aren't available yet.");
  const usage = await getUsage(db, workspaceId, now);
  if (usage.plan.id === "trial") throw new BillingError("Top-ups start on a paid plan. Upgrade first.");
  if (usage.topUpSpentCents + pack.priceCents > usage.billing.topUpCapCents) {
    throw new BillingError("This top-up would go over your monthly top-up cap. Raise the cap first. Nothing was charged.");
  }
  const [row] = await db
    .insert(topUp)
    .values({ workspaceId, kind, quantity: pack.quantity, priceCents: pack.priceCents, periodStart: usage.period.start, purchasedById: userId })
    .returning();
  return row;
}

export async function setTopUpCap(db: EventDb, workspaceId: string, cents: number) {
  if (!Number.isInteger(cents) || cents < 0 || cents > 1_000_000) throw new BillingError("Set a cap between $0 and $10,000.");
  await getBilling(db, workspaceId);
  await db.update(workspaceBilling).set({ topUpCapCents: cents }).where(eq(workspaceBilling.workspaceId, workspaceId));
}

/** Record contacts the Prospector revealed. Call only after checking `remaining`. */
export async function recordContactUsage(db: EventDb, workspaceId: string, quantity: number, reference?: string) {
  if (quantity <= 0) return;
  await db.insert(usageEvent).values({ workspaceId, kind: "contact", quantity, reference });
}

export type CostStatus = {
  costMicros: number;
  budgetMicros: number;
  share: number;
  over: boolean;
};

/** Our provider cost for the workspace this period against the 30% target (or the trial budget). */
export async function costStatus(db: EventDb, usage: UsageSummary, workspaceId: string): Promise<CostStatus> {
  const [row] = await db
    .select({ micros: sql<number>`coalesce(sum(${agentEvent.costMicros}), 0)::bigint` })
    .from(agentEvent)
    .where(
      and(
        eq(agentEvent.workspaceId, workspaceId),
        gte(agentEvent.occurredAt, usage.period.start),
        usage.period.end ? lt(agentEvent.occurredAt, usage.period.end) : undefined,
      ),
    );
  const costMicros = Number(row.micros);
  const budgetMicros =
    usage.plan.monthlyPriceCents === 0 ? TRIAL_COST_BUDGET_MICROS : Math.round(usage.plan.monthlyPriceCents * 10_000 * COST_TARGET_SHARE);
  return { costMicros, budgetMicros, share: budgetMicros ? costMicros / budgetMicros : 0, over: costMicros >= budgetMicros };
}
