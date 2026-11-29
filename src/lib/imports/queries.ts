import { and, eq } from "drizzle-orm";
import { campaign, leadImport } from "@/db/schema";
import type { EventDb } from "@/lib/events/track";

export async function getImport(db: EventDb, workspaceId: string, importId: string) {
  const [row] = await db
    .select({ imp: leadImport, campaignName: campaign.name })
    .from(leadImport)
    .innerJoin(campaign, eq(campaign.id, leadImport.campaignId))
    .where(and(eq(leadImport.id, importId), eq(leadImport.workspaceId, workspaceId)));
  return row ?? null;
}
