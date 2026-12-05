// Our provider cost across workspaces, for the staff cost page.
import { desc, eq, sql } from "drizzle-orm";
import { agentEvent, campaign, organization, writeBatch } from "@/db/schema";
import type { EventDb } from "@/lib/events/track";
import { costStatus, getUsage, type CostStatus, type UsageSummary } from "./usage";

export type WorkspaceCost = { id: string; name: string; usage: UsageSummary; cost: CostStatus };

export async function workspaceCosts(db: EventDb, limit = 200): Promise<WorkspaceCost[]> {
  const orgs = await db
    .select({ id: organization.id, name: organization.name })
    .from(organization)
    .orderBy(desc(organization.createdAt))
    .limit(limit);
  const rows: WorkspaceCost[] = [];
  for (const o of orgs) {
    const usage = await getUsage(db, o.id);
    rows.push({ ...o, usage, cost: await costStatus(db, usage, o.id) });
  }
  return rows.sort((a, b) => b.cost.share - a.cost.share);
}

/** Cost by agent and step over the last 30 days, most expensive first. */
export async function costByStep(db: EventDb) {
  const micros = sql<number>`coalesce(sum(${agentEvent.costMicros}), 0)::bigint`;
  return db
    .select({
      agent: agentEvent.agent,
      step: agentEvent.step,
      runs: sql<number>`count(*)::int`,
      micros,
      items: sql<number>`coalesce(sum(${agentEvent.count}), 0)::bigint`,
    })
    .from(agentEvent)
    .where(sql`${agentEvent.occurredAt} > now() - interval '30 days'`)
    .groupBy(agentEvent.agent, agentEvent.step)
    .orderBy(desc(micros));
}

/** Writer batches the cost guard is holding, oldest first. */
export async function heldBatches(db: EventDb) {
  return db
    .select({ id: writeBatch.id, leadCount: writeBatch.leadCount, workspace: organization.name, campaign: campaign.name })
    .from(writeBatch)
    .innerJoin(organization, eq(organization.id, writeBatch.workspaceId))
    .innerJoin(campaign, eq(campaign.id, writeBatch.campaignId))
    .where(eq(writeBatch.status, "held"))
    .orderBy(writeBatch.createdAt);
}
