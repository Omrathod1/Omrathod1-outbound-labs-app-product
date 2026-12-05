import { campaign, lead, leadImport, type SkippedRow } from "@/db/schema";
import { trackAgentStep, type EventDb } from "@/lib/events/track";
import { parseLeadCsv } from "./csv";

const CHUNK = 1000;

export type ImportInput = {
  workspaceId: string;
  userId: string;
  campaignName: string;
  fileName: string;
  csv: string;
};

export type ImportOutcome = { ok: false; error: string } | { ok: true; importId: string; campaignId: string };

/**
 * Import a CSV into a new draft campaign. Leads arrive without emails; the
 * Writer drafts those, and nothing sends until the campaign is approved.
 */
export async function importLeads(db: EventDb, input: ImportInput): Promise<ImportOutcome> {
  const parsed = parseLeadCsv(input.csv);
  if (!parsed.ok) return parsed;
  if (parsed.leads.length === 0) {
    return { ok: false, error: `None of the ${parsed.totalRows.toLocaleString("en-US")} rows had a usable email address. Nothing was imported.` };
  }

  const started = Date.now();
  const result = await db.transaction(async (tx) => {
    const [c] = await tx
      .insert(campaign)
      .values({ workspaceId: input.workspaceId, name: input.campaignName })
      .returning();
    for (let i = 0; i < parsed.leads.length; i += CHUNK) {
      await tx.insert(lead).values(
        parsed.leads.slice(i, i + CHUNK).map((l) => ({ ...l, workspaceId: input.workspaceId, campaignId: c.id })),
      );
    }
    const skipped: SkippedRow[] = parsed.skipped;
    const [imp] = await tx
      .insert(leadImport)
      .values({
        workspaceId: input.workspaceId,
        campaignId: c.id,
        importedById: input.userId,
        fileName: input.fileName.slice(0, 200),
        totalRows: parsed.totalRows,
        importedRows: parsed.leads.length,
        skipped,
      })
      .returning();
    return { importId: imp.id, campaignId: c.id };
  });

  await trackAgentStep(db, {
    workspaceId: input.workspaceId,
    runId: result.importId,
    campaignId: result.campaignId,
    agent: "prospector",
    step: "leads.import",
    status: "succeeded",
    durationMs: Date.now() - started,
    count: parsed.leads.length,
    metadata: { totalRows: parsed.totalRows, skipped: parsed.skipped.length },
  });
  return { ok: true, ...result };
}
