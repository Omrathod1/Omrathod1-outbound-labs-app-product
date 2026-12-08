import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getDb } from "@/db";
import { REPLY_CLASSES } from "@/db/schema";
import { canManageBilling } from "@/lib/billing/roles";
import { getCloserSettings, listInbox } from "@/lib/closer/run";
import { wordCount } from "@/lib/playbook";
import { requireSession } from "@/lib/session";
import { ReclassifyForm, ReplyForm, SettingsForm, SmallAction } from "./forms";

export const metadata: Metadata = { title: "Replies" };

export default function RepliesPage({ searchParams }: PageProps<"/app/replies">) {
  return (
    <>
      <Link href="/app" className="text-sm text-sky hover:underline">
        ← Workspace
      </Link>
      <Suspense fallback={<p className="mt-6 text-dim">Loading replies</p>}>
        <Replies searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const when = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
const pct = (c: number | null) => (c === null ? "" : ` · ${Math.round(c * 100)}% sure`);

async function Replies({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { session, user } = await requireSession();
  const workspaceId = session.activeOrganizationId;
  if (!workspaceId) redirect("/app");
  const show = (await searchParams).show === "all" ? "all" : "waiting";
  const db = getDb();
  const [{ items, tasks }, settings, manage] = await Promise.all([
    listInbox(db, workspaceId, show),
    getCloserSettings(db, workspaceId),
    canManageBilling(db, workspaceId, user.id),
  ]);

  return (
    <section className="rise-in mt-6 flex flex-col gap-8">
      <div>
        <p className="label">The Closer</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">Replies</h1>
        <p className="mt-2 text-[19px] text-soft">
          When a lead replies, their follow-ups stop at once. The Closer sorts the reply and drafts an answer. Nothing sends
          until you approve it, unless you let a campaign reply on its own.
        </p>
        <p className="mt-3 text-sm">
          {show === "waiting" ? (
            <Link href="/app/replies?show=all" className="text-sky hover:underline">Show all replies</Link>
          ) : (
            <Link href="/app/replies" className="text-sky hover:underline">Show only replies waiting for you</Link>
          )}
        </p>
      </div>

      {tasks.length > 0 && (
        <div className="rounded-[18px] border border-hairline p-6">
          <h2 className="text-[19px] font-medium tracking-[-0.015em]">To do</h2>
          <ul className="mt-3 flex flex-col gap-3">
            {tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap items-start justify-between gap-3">
                <p className="text-soft">
                  {t.note}
                  {t.dueAt && <span className="ml-2 font-mono text-sm text-dim">due {t.dueAt.toISOString().slice(0, 10)}</span>}
                </p>
                <SmallAction action="task" fields={{ taskId: t.id }} label="Done" pending="Saving" />
              </li>
            ))}
          </ul>
        </div>
      )}

      {items.length === 0 ? (
        <p className="text-soft">
          {show === "waiting" ? "Nothing is waiting for you." : "No replies yet."} Replies arrive once a mailbox is connected.
        </p>
      ) : (
        <ol className="flex flex-col gap-4">
          {items.map(({ inbound: m, lead: l, campaignName, replies }) => {
            const draft = replies.find((r) => r.status === "draft");
            const latest = replies[0];
            const cls = m.correctedClass ?? m.replyClass;
            return (
              <li key={m.id} className="rounded-[18px] border border-hairline p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[19px] font-medium tracking-[-0.015em]">
                      {l ? [l.firstName, l.lastName].filter(Boolean).join(" ") || l.email : m.fromEmail}
                    </h2>
                    <p className="text-sm text-soft">
                      {l && [l.title, l.company].filter(Boolean).join(", ")}
                      {campaignName && <span className="ml-2 text-dim">{campaignName}</span>}
                      <span className="ml-2 font-mono text-dim">{when(m.receivedAt)}</span>
                    </p>
                  </div>
                  <p className="label">
                    {m.status === "new" ? "Reading" : cls ? cls.replace(/_/g, " ") : "unsorted"}
                    {m.correctedClass ? " · corrected" : pct(m.confidence)}
                  </p>
                </div>

                <blockquote className="mt-4 border-l-2 border-hairline pl-4 whitespace-pre-line text-soft">{m.body.slice(0, 2000)}</blockquote>

                {(m.reason || m.tone) && (
                  <p className="mt-3 text-sm text-dim">
                    {m.reason}
                    {m.tone && ` Tone: ${m.tone.length}, ${m.tone.formality}, ${m.tone.stance}.`}
                    {m.topics.length > 0 && ` Topics: ${m.topics.map((t) => t.replace(/_/g, " ")).join(", ")}.`}
                  </p>
                )}
                {m.humanReason && <p className="mt-3 text-sm text-amber">{m.humanReason}</p>}

                {draft ? (
                  <div className="mt-4 flex flex-col gap-2">
                    {draft.kind !== "answer" && <p className="label">{draft.kind === "nudge" ? `Nudge ${draft.nudgeStep} of 4` : "Revival note"}</p>}
                    {draft.problems.length > 0 && <p className="text-sm text-amber">Checks flagged: {draft.problems.join("; ")}.</p>}
                    <ReplyForm replyId={draft.id} body={draft.body} words={wordCount(draft.body)} />
                  </div>
                ) : (
                  latest && (
                    <p className="mt-4 text-sm text-soft">
                      {latest.status === "sent"
                        ? `Replied ${latest.autoSent ? "automatically, under your auto-reply approval" : "after your approval"}.`
                        : latest.status === "approved" || latest.status === "queued"
                          ? latest.autoSent
                            ? "Approved under your auto-reply approval. Sends once a mailbox is connected."
                            : "Approved. Sends once a mailbox is connected."
                          : latest.status === "failed"
                            ? `The reply didn't send: ${latest.sendError}. It won't be retried automatically.`
                            : "No reply sent."}
                    </p>
                  )
                )}

                <div className="mt-4 flex flex-wrap items-start gap-3">
                  {m.status !== "new" && <ReclassifyForm inboundId={m.id} current={cls} classes={REPLY_CLASSES} />}
                  {m.status === "needs_human" && <SmallAction action="close" fields={{ inboundId: m.id }} label="Done, no reply" pending="Saving" />}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="rounded-[18px] border border-hairline p-6">
        <h2 className="text-[19px] font-medium tracking-[-0.015em]">Settings</h2>
        {!manage && <p className="mt-1 text-sm text-dim">Only owners and admins can change these.</p>}
        <div className="mt-3">
          <SettingsForm bookingUrl={settings.bookingUrl} stopWholeDomain={settings.stopWholeDomain} disabled={!manage} />
        </div>
      </div>
    </section>
  );
}
