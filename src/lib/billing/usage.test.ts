import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agentEvent, topUp, user, workspaceBilling } from "@/db/schema";
import { createTestDb, seedWorkspace } from "../../../test/db";
import { PLANS_BY_ID } from "./plans";
import {
  BillingError,
  costStatus,
  currentPeriod,
  getUsage,
  previewBatch,
  recordContactUsage,
  requestTopUp,
  setTopUpCap,
} from "./usage";

let t: Awaited<ReturnType<typeof createTestDb>>;
let workspaceId: string;

beforeEach(async () => {
  t = await createTestDb();
  workspaceId = await seedWorkspace(t.db);
  await t.db.insert(user).values({ id: "u1", name: "Dana", email: "dana@example.com" });
});
afterEach(async () => t.close());

async function onGrowth(anchor = new Date("2026-11-15T00:00:00Z")) {
  await getUsage(t.db, workspaceId);
  await t.db
    .update(workspaceBilling)
    .set({ plan: "growth", status: "active", periodAnchor: anchor })
    .where(eq(workspaceBilling.workspaceId, workspaceId));
}

describe("currentPeriod", () => {
  const growth = PLANS_BY_ID.growth;
  it("counts whole months from the anchor", () => {
    const p = currentPeriod(new Date("2026-01-31T10:00:00Z"), growth, new Date("2026-03-05T00:00:00Z"));
    expect(p.start.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(p.end?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
  });
  it("starts on the anchor itself", () => {
    const a = new Date("2026-11-15T00:00:00Z");
    expect(currentPeriod(a, growth, a).start).toEqual(a);
  });
  it("never resets a trial", () => {
    const a = new Date("2026-01-01T00:00:00Z");
    expect(currentPeriod(a, PLANS_BY_ID.trial, new Date("2027-06-01T00:00:00Z"))).toEqual({ start: a, end: null });
  });
});

describe("getUsage", () => {
  it("starts every workspace on the trial", async () => {
    const u = await getUsage(t.db, workspaceId);
    expect(u.plan.id).toBe("trial");
    expect(u.email).toEqual({ included: 750, topUps: 0, used: 0, remaining: 750 });
    expect(u.billing.topUpCapCents).toBe(0);
  });

  it("counts contacts in the period, and only paid top-ups add to the allowance", async () => {
    // Anchor the period on today so the rows written with the database clock fall inside it.
    const anchor = new Date(Date.now() - 60_000);
    await onGrowth(anchor);
    await recordContactUsage(t.db, workspaceId, 40, "c1");
    const { period } = await getUsage(t.db, workspaceId);
    await t.db.insert(topUp).values([
      { workspaceId, kind: "email", quantity: 1000, priceCents: 3000, periodStart: period.start, purchasedById: "u1", status: "paid" },
      { workspaceId, kind: "email", quantity: 1000, priceCents: 3000, periodStart: period.start, purchasedById: "u1" },
    ]);
    const u = await getUsage(t.db, workspaceId);
    expect(u.contact).toEqual({ included: 1000, topUps: 0, used: 40, remaining: 960 });
    expect(u.email).toEqual({ included: 5000, topUps: 1000, used: 0, remaining: 6000 });
    // Pending packs count against the cap so two clicks can't overspend it.
    expect(u.topUpSpentCents).toBe(6000);

    const nextMonth = new Date(anchor.getTime() + 32 * 86_400_000);
    const later = await getUsage(t.db, workspaceId, nextMonth);
    expect(later.contact.used).toBe(0);
    expect(later.email.topUps).toBe(0);
  });
});

describe("previewBatch", () => {
  it("says a batch fits when it does", async () => {
    const u = await getUsage(t.db, workspaceId);
    expect(previewBatch(u, "email", 300)).toMatchObject({ remaining: 750, short: 0, packCostCents: 0, fitsTopUpCap: true });
  });

  it("prices the shortfall in packs and checks the owner's cap", async () => {
    await onGrowth(new Date(Date.now() - 60_000));
    let u = await getUsage(t.db, workspaceId);
    expect(previewBatch(u, "email", 6200)).toMatchObject({ short: 1200, packsNeeded: 2, packCostCents: 6000, fitsTopUpCap: false });
    await setTopUpCap(t.db, workspaceId, 6000);
    u = await getUsage(t.db, workspaceId);
    expect(previewBatch(u, "email", 6200).fitsTopUpCap).toBe(true);
  });

  it("never offers contact packs before they're priced", async () => {
    const u = await getUsage(t.db, workspaceId);
    expect(previewBatch(u, "contact", 500)).toMatchObject({ short: 400, packsNeeded: 0, fitsTopUpCap: false });
  });
});

describe("requestTopUp", () => {
  it("refuses on the trial and over the cap, and charges nothing", async () => {
    await expect(requestTopUp(t.db, { workspaceId, userId: "u1", kind: "email" })).rejects.toThrow(/paid plan/);
    await onGrowth(new Date(Date.now() - 60_000));
    await expect(requestTopUp(t.db, { workspaceId, userId: "u1", kind: "email" })).rejects.toBeInstanceOf(BillingError);
    expect(await t.db.select().from(topUp)).toHaveLength(0);
  });

  it("records a pending pack inside the cap, which doesn't count until paid", async () => {
    await onGrowth(new Date(Date.now() - 60_000));
    await setTopUpCap(t.db, workspaceId, 3000);
    const pack = await requestTopUp(t.db, { workspaceId, userId: "u1", kind: "email" });
    expect(pack.status).toBe("pending_payment");
    expect((await getUsage(t.db, workspaceId)).email.remaining).toBe(5000);
    await expect(requestTopUp(t.db, { workspaceId, userId: "u1", kind: "email" })).rejects.toThrow(/cap/);
  });

  it("rejects a negative or silly cap", async () => {
    await expect(setTopUpCap(t.db, workspaceId, -1)).rejects.toBeInstanceOf(BillingError);
    await expect(setTopUpCap(t.db, workspaceId, 2_000_000)).rejects.toBeInstanceOf(BillingError);
  });
});

describe("costStatus", () => {
  it("compares provider cost with 30% of the plan price", async () => {
    await onGrowth(new Date(Date.now() - 60_000));
    await t.db.insert(agentEvent).values([
      { workspaceId, runId: "r1", agent: "researcher", step: "profile.build", status: "succeeded", costMicros: 20_000_000 },
      { workspaceId, runId: "r2", agent: "writer", step: "email.write", status: "succeeded", costMicros: 25_000_000 },
    ]);
    const u = await getUsage(t.db, workspaceId);
    const c = await costStatus(t.db, u, workspaceId);
    // 30% of $149 is $44.70.
    expect(c.budgetMicros).toBe(44_700_000);
    expect(c.costMicros).toBe(45_000_000);
    expect(c.over).toBe(true);
  });

  it("gives a trial a fixed $5 budget", async () => {
    const u = await getUsage(t.db, workspaceId);
    expect((await costStatus(t.db, u, workspaceId)).budgetMicros).toBe(5_000_000);
  });
});
