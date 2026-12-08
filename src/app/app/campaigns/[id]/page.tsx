import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { StatusPill } from "@/components/status-pill";
import { getDb } from "@/db";
import { ChargePreview } from "@/components/charge-preview";
import { getUsage, previewBatch } from "@/lib/billing/usage";
import { getCampaignReview } from "@/lib/campaigns/queries";
import { listResearchRuns } from "@/lib/research/run";
import { currentSegments } from "@/lib/strategist/run";
import { writerStatus } from "@/lib/writer/run";
import { Refresher } from "../../research/[id]/refresher";
import { WriteForm } from "./write-form";
import { requireSession } from "@/lib/session";
import { canManageBilling } from "@/lib/billing/roles";
import { AutoRepliesToggle } from "../../replies/forms";
import { ActionButton } from "../action-button";
import { approveAction, pauseAction, removeEmailAction, removeLeadAction, resumeAction } from "../actions";

export const metadata: Metadata = { title: "Campaign" };

export default function CampaignPage({ params }: PageProps<"/app/campaigns/[id]">) {
  return (
    <>
      <Link href="/app" className="text-sm text-sky hover:underline">
        ← All campaigns
      </Link>
      <Suspense fallback={<p className="mt-6 text-dim">Loading the campaign</p>}>
        <Review params={params} />
      </Suspense>
    </>
  );
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

async function Review({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session, user } = await requireSession();
  if (!session.activeOrganizationId) redirect("/app");
  if (!z.string().uuid().safeParse(id).success) notFound();

  const db = getDb();
  const [review, usage, batches, profiles, segments, manage] = await Promise.all([
    getCampaignReview(db, session.activeOrganizationId, id),
    getUsage(db, session.activeOrganizationId),
    writerStatus(db, session.activeOrganizationId, id),
    listResearchRuns(db, session.activeOrganizationId, 10),
    currentSegments(db, session.activeOrganizationId),
    canManageBilling(db, session.activeOrganizationId, user.id),
  ]);
  if (!review) notFound();
  const writing = batches.find((b) => b.status === "queued" || b.status === "held" || b.status === "submitted");
  const hasProfile = profiles.some((r) => r.status === "succeeded");
  const last = batches[0];
  const lastNote = !writing && last && (last.status === "failed" || last.failed > 0) ? last.note : null;
  const { campaign: c, leads, approvals, totalLeads, toApprove, leadsToApprove } = review;

  const reviewing = c.status === "awaiting_approval";
  const fields = { campaignId: c.id };

  return (
    <section className="rise-in mt-6 flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <StatusPill status={c.status} />
        <h1 className="text-[40px] leading-tight font-[450] tracking-[-0.03em]">{c.name}</h1>
        {reviewing && (
          <p className="text-[19px] text-soft">
            {plural(toApprove, "email", "emails")} to {plural(leadsToApprove, "lead", "leads")}. Nothing sends until you
            approve. Remove any lead or email you don&apos;t want first.
          </p>
        )}
        {reviewing && <ChargePreview preview={previewBatch(usage, "email", toApprove)} />}
        {c.status === "draft" && writing && (
          <>
            <Refresher everyMs={15_000} />
            <p className="text-[19px] text-soft">
              {writing.status === "held"
                ? writing.note
                : `The Writer is writing ${c.language} emails for ${plural(writing.leadCount, "lead", "leads")}. This usually takes under an hour. The campaign comes to you for approval when it's done, and nothing sends before that.`}
            </p>
          </>
        )}
        {c.status === "draft" && !writing && (
          <p className="text-[19px] text-soft">
            {plural(totalLeads, "lead", "leads")}, no emails written yet.{" "}
            {hasProfile
              ? "The Writer writes a full sequence for each lead from your business profile. The campaign then comes to you for approval. Nothing sends before that."
              : "The Writer needs your business profile to write from."}
          </p>
        )}
        {lastNote && <p className="text-sm text-amber">{lastNote}</p>}
        {c.status === "approved" && (
          <p className="text-[19px] text-soft">Approved. The Sender sends only the emails below, exactly as approved.</p>
        )}
        {c.status === "paused" && (
          <p className="text-[19px] text-soft">
            {c.pausedReason ?? "Paused."} Nothing else will send until you resume.
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-3">
          {reviewing && (
            <ActionButton
              action={approveAction}
              fields={fields}
              variant="primary"
              label={`Approve ${plural(toApprove, "email", "emails")}`}
              pendingLabel="Approving"
            />
          )}
          {c.status === "draft" && !writing && (
            hasProfile ? (
              <WriteForm
                campaignId={c.id}
                language={c.segmentId ? c.language : (segments[0]?.language ?? c.language)}
                steps={c.sequenceSteps}
                segmentId={c.segmentId}
                segments={segments.map((sg) => ({ id: sg.id, name: sg.name, fitScore: sg.fitScore, language: sg.language }))}
              />
            ) : (
              <Link href="/app/research" className="btn-primary px-4 py-2.5 font-medium">
                Build your business profile first
              </Link>
            )
          )}
          {c.status === "approved" && (
            <ActionButton action={pauseAction} fields={fields} label="Pause campaign" pendingLabel="Pausing" />
          )}
          {c.status === "paused" && (
            <ActionButton action={resumeAction} fields={fields} variant="primary" label="Resume campaign" pendingLabel="Resuming" />
          )}
        </div>
      </div>

      <ol className="flex flex-col gap-4">
        {leads.map((l) => (
          <li
            key={l.id}
            className={`rounded-[18px] border border-hairline p-6 ${l.removedAt ? "opacity-50" : ""}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[19px] font-medium tracking-[-0.015em]">
                  {[l.firstName, l.lastName].filter(Boolean).join(" ") || l.email}
                </h2>
                <p className="text-sm text-soft">
                  {[l.title, l.company].filter(Boolean).join(", ")}
                  <span className="ml-2 font-mono text-dim">{l.email}</span>
                </p>
              </div>
              {l.removedAt ? (
                <span className="text-sm text-dim">Removed. Nothing will be sent to this lead.</span>
              ) : (
                reviewing && (
                  <ActionButton
                    action={removeLeadAction}
                    fields={{ ...fields, leadId: l.id }}
                    label="Remove lead"
                    pendingLabel="Removing"
                  />
                )
              )}
            </div>
            {l.emails.length === 0 && <p className="mt-3 text-sm text-dim">No emails yet.</p>}
            <ol className="mt-4 flex flex-col gap-3 empty:hidden">
              {l.emails.map((e) => (
                <li key={e.id} className={`rounded-[10px] border border-hairline p-4 ${e.status === "removed" ? "opacity-50" : ""}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="label">
                      {e.sequenceStep === 1 ? "First email" : `Follow-up ${e.sequenceStep - 1}`} · {e.status}
                    </p>
                    {reviewing && e.status === "draft" && !l.removedAt && (
                      <ActionButton
                        action={removeEmailAction}
                        fields={{ ...fields, emailId: e.id }}
                        label="Remove email"
                        pendingLabel="Removing"
                      />
                    )}
                  </div>
                  <p className="mt-2 font-medium">{e.subject}</p>
                  <p className="mt-1 whitespace-pre-line text-soft">{e.body}</p>
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>

      {totalLeads > leads.length && (
        <p className="text-sm text-dim">
          Showing the first {leads.length.toLocaleString("en-US")} of {plural(totalLeads, "lead", "leads")}.
        </p>
      )}

      {(c.status === "approved" || c.status === "paused" || c.status === "completed") && (
        <div className="rounded-[18px] border border-hairline p-6">
          <h2 className="text-[19px] font-medium tracking-[-0.015em]">Replies</h2>
          <p className="mt-1 text-soft">
            {c.autoReplyApprovalId
              ? "The Closer sends a reply on its own when it's at least 85% sure someone is interested, asking a question or saying not now, and the reply passes every check. Pricing negotiation, legal, security, contracts, complaints and questions about automation always come to you."
              : "Every reply the Closer drafts waits for you on the Replies page. You can let it answer simple replies on its own instead."}
          </p>
          <div className="mt-3 flex flex-wrap items-start gap-3">
            <AutoRepliesToggle campaignId={c.id} on={Boolean(c.autoReplyApprovalId)} disabled={!manage} />
            <Link href="/app/replies" className="rounded-[10px] px-3 py-1.5 text-sm text-sky hover:underline">
              Open replies
            </Link>
          </div>
          {!manage && <p className="mt-2 text-sm text-dim">Only owners and admins can change this.</p>}
        </div>
      )}

      {approvals.length > 0 && (
        <div className="rounded-[18px] border border-hairline p-6">
          <h2 className="text-[19px] font-medium tracking-[-0.015em]">Approval record</h2>
          <ul className="mt-3 flex flex-col gap-1 font-mono text-sm text-soft">
            {approvals.map((a) => (
              <li key={a.id}>
                <span className="text-mint">✓</span> {a.approvedBy}{" "}
                {a.kind === "auto_replies"
                  ? "let the Closer send replies on its own"
                  : a.kind === "reply"
                    ? "approved a reply"
                    : `approved ${plural(a.emailCount, "email", "emails")}`}{" "}
                in the {a.channel} · {a.approvedAt.toISOString().slice(0, 16).replace("T", " ")} UTC
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
