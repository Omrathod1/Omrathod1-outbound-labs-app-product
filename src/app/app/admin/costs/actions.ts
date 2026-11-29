"use server";

import { notFound } from "next/navigation";
import { refresh } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { isStaff } from "@/lib/billing/roles";
import { requireSession } from "@/lib/session";
import { WriterError, releaseHeldBatch } from "@/lib/writer/run";

export type ReleaseState = { error?: string };

export async function releaseAction(_prev: ReleaseState, form: FormData): Promise<ReleaseState> {
  const { user } = await requireSession();
  if (!isStaff(user.email)) notFound();
  const id = z.string().uuid().safeParse(form.get("batchId"));
  if (!id.success) return { error: "That batch link isn't valid. Reload the page." };
  try {
    await releaseHeldBatch(getDb(), id.data);
  } catch (err) {
    if (err instanceof WriterError) return { error: err.message };
    throw err;
  }
  refresh();
  return {};
}
