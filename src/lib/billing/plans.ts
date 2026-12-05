// Plan allowances (D10: subscription only). Prices and email counts are the
// plan's public figures. Contact counts are provisional until we know the
// Inbound Labs cost per verified contact (D6, D8): set them so data stays
// under about 30% of plan revenue.
import type { PlanId, UsageKind } from "@/db/schema";

export type Plan = {
  id: PlanId;
  name: string;
  /** Monthly price in cents. Yearly plans are billed yearly but metered monthly. */
  monthlyPriceCents: number;
  yearlyPriceCents: number | null;
  /** Included per month. For the trial, included once and never reset. */
  included: Record<UsageKind, number>;
  resets: boolean;
};

export const PLAN_LIST: Plan[] = [
  { id: "trial", name: "Trial", monthlyPriceCents: 0, yearlyPriceCents: null, included: { email: 750, contact: 100 }, resets: false },
  { id: "growth", name: "Growth", monthlyPriceCents: 14_900, yearlyPriceCents: 149_000, included: { email: 5_000, contact: 1_000 }, resets: true },
  { id: "scale", name: "Scale", monthlyPriceCents: 49_900, yearlyPriceCents: 499_000, included: { email: 25_000, contact: 5_000 }, resets: true },
];

export const PLANS_BY_ID = Object.fromEntries(PLAN_LIST.map((p) => [p.id, p])) as Record<PlanId, Plan>;

/** Top-up packs an owner can buy inside their cap. Emails match Growth's price per email. */
export const TOP_UP_PACKS: Record<UsageKind, { quantity: number; priceCents: number } | null> = {
  email: { quantity: 1_000, priceCents: 3_000 },
  // Set once the cost per verified contact is known.
  contact: null,
};

/** Our provider cost (AI and data) should stay under this share of plan revenue. */
export const COST_TARGET_SHARE = 0.3;
/** Trials have no revenue, so they get a fixed provider-cost budget instead, in micro-dollars. */
export const TRIAL_COST_BUDGET_MICROS = 5_000_000;
