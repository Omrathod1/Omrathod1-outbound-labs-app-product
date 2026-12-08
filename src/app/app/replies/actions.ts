"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { REPLY_CLASSES } from "@/db/schema";
import { getDb } from "@/db";
import { canManageBilling } from "@/lib/billing/roles";
import {
  CloserError,
  approveReply,
  closeInbound,
  completeTask,
  discardReply,
  reclassify,
  saveCloserSettings,
  setAutoReplies,
} from "@/lib/closer/run";
import { requireSession } from "@/lib/session";

export type ReplyState = { error?: string; done?: string };

const id = z.string().uuid();

async function context() {
  const { session, user } = await requireSession();
  if (!session.activeOrganizationId) redirect("/app");
  return { userId: user.id, workspaceId: session.activeOrganizationId };
}

async function run(fn: () => Promise<unknown>, done?: string): Promise<ReplyState> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof CloserError) return { error: `${err.message} Nothing was sent.` };
    if (err instanceof z.ZodError) return { error: "That form isn't valid. Reload the page and try again. Nothing was sent." };
    throw err;
  }
  refresh();
  return { done };
}

export async function approveReplyAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  const ctx = await context();
  return run(
    () => approveReply(getDb(), { ...ctx, replyId: id.parse(form.get("replyId")), body: String(form.get("body") ?? "") }),
    "Approved. It sends within a minute once a mailbox is connected.",
  );
}

export async function discardReplyAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  const ctx = await context();
  return run(() => discardReply(getDb(), { ...ctx, replyId: id.parse(form.get("replyId")) }), "Discarded. Nothing was sent.");
}

export async function closeInboundAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  const ctx = await context();
  return run(() => closeInbound(getDb(), { ...ctx, inboundId: id.parse(form.get("inboundId")) }), "Marked done. Nothing was sent.");
}

export async function reclassifyAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  const ctx = await context();
  return run(
    () => reclassify(getDb(), { ...ctx, inboundId: id.parse(form.get("inboundId")), replyClass: z.enum(REPLY_CLASSES).parse(form.get("replyClass")) }),
    "Saved. The Closer learns from corrections in this workspace.",
  );
}

export async function completeTaskAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  const ctx = await context();
  return run(() => completeTask(getDb(), ctx.workspaceId, id.parse(form.get("taskId"))));
}

export async function saveSettingsAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  const ctx = await context();
  if (!(await canManageBilling(getDb(), ctx.workspaceId, ctx.userId))) return { error: "Only owners and admins can change these settings." };
  const raw = String(form.get("bookingUrl") ?? "").trim();
  const url = z.string().url().refine((u) => u.startsWith("https://"), "https only").safeParse(raw);
  if (raw && !url.success) return { error: "The booking link must be a full https:// address. Nothing was saved." };
  return run(
    () => saveCloserSettings(getDb(), ctx.workspaceId, { bookingUrl: raw || null, stopWholeDomain: form.get("stopWholeDomain") === "on" }),
    "Saved.",
  );
}

export async function autoRepliesAction(_prev: ReplyState, form: FormData): Promise<ReplyState> {
  const ctx = await context();
  if (!(await canManageBilling(getDb(), ctx.workspaceId, ctx.userId))) return { error: "Only owners and admins can change auto-replies." };
  const on = form.get("on") === "true";
  return run(
    () => setAutoReplies(getDb(), { ...ctx, campaignId: id.parse(form.get("campaignId")), on }),
    on ? "Auto-replies are on. Your approval is recorded." : "Auto-replies are off. Every reply waits for you.",
  );
}
