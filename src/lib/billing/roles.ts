import { and, eq } from "drizzle-orm";
import { member } from "@/db/schema";
import type { EventDb } from "@/lib/events/track";

/** Owners and admins manage billing; members can see it. */
export async function canManageBilling(db: EventDb, workspaceId: string, userId: string) {
  const [row] = await db
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, workspaceId), eq(member.userId, userId)));
  return row ? row.role.split(",").some((r) => r === "owner" || r === "admin") : false;
}

/** Outbound Labs staff who can see the cost page. Set ADMIN_EMAILS as a comma-separated list. */
export function isStaff(email: string) {
  const list = (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.includes(email.toLowerCase());
}

/** Top-ups, upgrades and cancelling need the payment provider. Until it's set, nothing can be charged. */
export function billingConnected() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}
