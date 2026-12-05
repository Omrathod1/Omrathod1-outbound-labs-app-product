"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { ResearchInputError, requestResearch, type ResearchRequest } from "@/lib/research/run";
import { requireSession } from "@/lib/session";

export type ResearchFormState = { error?: string };

export async function startResearchAction(_prev: ResearchFormState, form: FormData): Promise<ResearchFormState> {
  const { session, user } = await requireSession();
  const workspaceId = session.activeOrganizationId;
  if (!workspaceId) redirect("/app");

  const field = (name: string) => String(form.get(name) ?? "");
  const request: ResearchRequest =
    field("mode") === "answers"
      ? { kind: "answers", sells: field("sells"), buyers: field("buyers"), regions: field("regions") }
      : { kind: "url", url: field("url") };
  if (request.kind === "url" && !request.url.trim()) return { error: "Paste your website address, or answer the 3 questions instead." };

  let id: string;
  try {
    id = await requestResearch(getDb(), { workspaceId, userId: user.id, request });
  } catch (err) {
    if (err instanceof ResearchInputError) return { error: `${err.message} Nothing was saved.` };
    throw err;
  }
  redirect(`/app/research/${id}`);
}
