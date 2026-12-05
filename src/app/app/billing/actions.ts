"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { getDb } from "@/db";
import { billingConnected, canManageBilling } from "@/lib/billing/roles";
import { BillingError, requestTopUp, setTopUpCap } from "@/lib/billing/usage";
import { requireSession } from "@/lib/session";

export type BillingState = { error?: string; done?: string };

async function manager() {
  const { session, user } = await requireSession();
  const workspaceId = session.activeOrganizationId;
  if (!workspaceId) redirect("/app");
  const db = getDb();
  if (!(await canManageBilling(db, workspaceId, user.id))) {
    return { error: "Only a workspace owner or admin can change billing. Nothing was changed." } as const;
  }
  return { db, workspaceId, userId: user.id } as const;
}

export async function setCapAction(_prev: BillingState, form: FormData): Promise<BillingState> {
  const m = await manager();
  if ("error" in m) return { error: m.error };
  const dollars = Number(String(form.get("cap") ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isFinite(dollars)) return { error: "Enter the cap as a number of dollars, like 60. Nothing was changed." };
  try {
    await setTopUpCap(m.db, m.workspaceId, Math.round(dollars * 100));
  } catch (err) {
    if (err instanceof BillingError) return { error: `${err.message} Nothing was changed.` };
    throw err;
  }
  refresh();
  return { done: "Top-up cap saved." };
}

export async function topUpAction(_prev: BillingState, form: FormData): Promise<BillingState> {
  const m = await manager();
  if ("error" in m) return { error: m.error };
  if (!billingConnected()) {
    return { error: "Billing isn't connected yet, so top-ups can't be bought. Nothing was charged." };
  }
  const kind = form.get("kind") === "contact" ? "contact" : "email";
  try {
    await requestTopUp(m.db, { workspaceId: m.workspaceId, userId: m.userId, kind });
  } catch (err) {
    if (err instanceof BillingError) return { error: err.message };
    throw err;
  }
  refresh();
  return { done: "Top-up requested. It's added once the payment goes through." };
}
