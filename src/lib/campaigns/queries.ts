import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { approval, campaign, emailMessage, lead, user } from "@/db/schema";
import type { EventDb } from "@/lib/events/track";

/** Campaigns in a workspace with email counts by status, newest first. */
export async function listCampaigns(db: EventDb, workspaceId: string) {
  return db
    .select({
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      pausedReason: campaign.pausedReason,
      createdAt: campaign.createdAt,
      toReview: sql<number>`count(${emailMessage.id}) filter (where ${emailMessage.status} = 'draft')`.mapWith(Number),
      approved: sql<number>`count(${emailMessage.id}) filter (where ${emailMessage.status} in ('approved', 'queued', 'sent'))`.mapWith(Number),
    })
    .from(campaign)
    .leftJoin(emailMessage, eq(emailMessage.campaignId, campaign.id))
    .where(eq(campaign.workspaceId, workspaceId))
    .groupBy(campaign.id)
    .orderBy(desc(campaign.createdAt));
}

/** One campaign with its leads, their emails and the approval history. */
export async function getCampaignReview(db: EventDb, workspaceId: string, campaignId: string, leadLimit = 200) {
  const [c] = await db
    .select()
    .from(campaign)
    .where(and(eq(campaign.id, campaignId), eq(campaign.workspaceId, workspaceId)));
  if (!c) return null;

  const leads = await db
    .select()
    .from(lead)
    .where(eq(lead.campaignId, c.id))
    .orderBy(asc(lead.createdAt), asc(lead.id))
    .limit(leadLimit);
  const [[{ totalLeads }], emails, approvals] = await Promise.all([
    db.select({ totalLeads: count() }).from(lead).where(eq(lead.campaignId, c.id)),
    leads.length
      ? db
          .select()
          .from(emailMessage)
          .where(inArray(emailMessage.leadId, leads.map((l) => l.id)))
          .orderBy(asc(emailMessage.sequenceStep))
      : Promise.resolve([]),
    db
      .select({
        id: approval.id,
        channel: approval.channel,
        kind: approval.kind,
        emailCount: approval.emailCount,
        approvedAt: approval.approvedAt,
        approvedBy: user.name,
      })
      .from(approval)
      .innerJoin(user, eq(user.id, approval.approvedById))
      .where(eq(approval.campaignId, c.id))
      .orderBy(desc(approval.approvedAt)),
  ]);

  const [counts] = await db
    .select({
      toApprove: sql<number>`count(*) filter (where ${emailMessage.status} = 'draft')`.mapWith(Number),
      liveLeads: sql<number>`count(distinct ${emailMessage.leadId}) filter (where ${emailMessage.status} = 'draft')`.mapWith(Number),
    })
    .from(emailMessage)
    .where(eq(emailMessage.campaignId, c.id));

  return {
    campaign: c,
    approvals,
    totalLeads,
    toApprove: counts.toApprove,
    leadsToApprove: counts.liveLeads,
    leads: leads.map((l) => ({ ...l, emails: emails.filter((e) => e.leadId === l.id) })),
  };
}
