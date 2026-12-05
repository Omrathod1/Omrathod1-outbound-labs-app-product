"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { MAX_FILE_BYTES } from "@/lib/imports/csv";
import { importLeads } from "@/lib/imports/import-leads";
import { requireSession } from "@/lib/session";

export type ImportState = { error?: string };

export async function importAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const { session, user } = await requireSession();
  const workspaceId = session.activeOrganizationId;
  if (!workspaceId) redirect("/app");

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file to import." };
  if (file.size > MAX_FILE_BYTES) return { error: "The file is over 5 MB. Split it and import each part." };

  const name = String(form.get("name") ?? "").trim() || file.name.replace(/\.csv$/i, "");
  const result = await importLeads(getDb(), {
    workspaceId,
    userId: user.id,
    campaignName: name.slice(0, 120),
    fileName: file.name,
    csv: await file.text(),
  });
  if (!result.ok) return { error: result.error };
  redirect(`/app/imports/${result.importId}`);
}
