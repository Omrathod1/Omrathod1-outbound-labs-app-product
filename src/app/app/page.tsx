import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { desc, eq } from "drizzle-orm";
import { StatusPill } from "@/components/status-pill";
import { getDb } from "@/db";
import { agentEvent, organization } from "@/db/schema";
import { listCampaigns } from "@/lib/campaigns/queries";
import { getUsage } from "@/lib/billing/usage";
import { readStoredProfile } from "@/lib/research/profile";
import { listResearchRuns } from "@/lib/research/run";
import { requireSession } from "@/lib/session";
import { waitingCount } from "@/lib/closer/run";
import { createSampleAction } from "./campaigns/actions";
import { CreateWorkspaceForm } from "./create-workspace-form";

export const metadata: Metadata = { title: "Workspace" };

export default function AppPage() {
  return (
    <Suspense fallback={<p className="text-dim">Loading your workspace</p>}>
      <Workspace />
    </Suspense>
  );
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

async function Workspace() {
  const { session } = await requireSession();
  const workspaceId = session.activeOrganizationId;

  if (!workspaceId) {
    return (
      <section className="rise-in">
        <p className="label">Step 1</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">Name your workspace</h1>
        <p className="mt-2 text-[19px] text-soft">Campaigns, mailboxes and approvals live in a workspace.</p>
        <CreateWorkspaceForm />
      </section>
    );
  }

  const db = getDb();
  const [[workspace], campaigns, events, [research], usage, replies] = await Promise.all([
    db.select().from(organization).where(eq(organization.id, workspaceId)).limit(1),
    listCampaigns(db, workspaceId),
    db
      .select()
      .from(agentEvent)
      .where(eq(agentEvent.workspaceId, workspaceId))
      .orderBy(desc(agentEvent.occurredAt))
      .limit(20),
    listResearchRuns(db, workspaceId, 1),
    getUsage(db, workspaceId),
    waitingCount(db, workspaceId),
  ]);
  const profile = research?.status === "succeeded" ? readStoredProfile(research.profile) : null;
  const waiting = campaigns.filter((c) => c.status === "awaiting_approval").length;

  return (
    <section className="rise-in flex flex-col gap-10">
      <div>
        <p className="label">Workspace</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">{workspace?.name}</h1>
        {waiting > 0 && (
          <p className="mt-2 text-[19px] text-soft">{plural(waiting, "campaign", "campaigns")} waiting for your approval.</p>
        )}
        {replies > 0 && (
          <p className="mt-2 text-[19px] text-soft">
            {plural(replies, "reply", "replies")} waiting for you.{" "}
            <Link href="/app/replies" className="text-sky hover:underline">
              Open replies
            </Link>
          </p>
        )}
      </div>

      {usage.email.remaining === 0 && (
        <div role="status" className="rounded-[18px] border border-orange/40 p-6">
          <h2 className="text-[19px] font-medium tracking-[-0.015em]">Sending is paused at your plan limit</h2>
          <p className="mt-1 text-soft">
            You&apos;ve used all {plural(usage.email.included + usage.email.topUps, "email", "emails")} for{" "}
            {usage.plan.resets ? "this period" : "the trial"}. Approved emails are waiting, not lost, and nothing was
            charged.{" "}
            <Link href="/app/billing" className="text-sky hover:underline">
              See plan and usage
            </Link>
          </p>
        </div>
      )}

      <div className="rounded-[18px] border border-hairline p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[19px] font-medium tracking-[-0.015em]">Your business</h2>
          <Link
            href={research ? `/app/research/${research.id}` : "/app/research"}
            className="rounded-[10px] border border-hairline px-3 py-1.5 text-sm text-soft hover:text-ink"
          >
            {profile ? "See profile" : research && research.status !== "failed" ? "See progress" : "Start research"}
          </Link>
        </div>
        <p className="mt-1 text-soft">
          {profile
            ? `${profile.companyName}: ${profile.oneLiner}`
            : research?.status === "queued" || research?.status === "running"
              ? "The Researcher is working on your profile."
              : research?.status === "failed"
                ? "The last research run didn't finish. Open it to see why."
                : "Paste your website and the Researcher writes a profile of what you sell and who buys it."}
        </p>
      </div>

      <div className="rounded-[18px] border border-hairline p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[19px] font-medium tracking-[-0.015em]">Campaigns</h2>
          <Link
            href="/app/import"
            className="rounded-[10px] border border-hairline px-3 py-1.5 text-sm text-soft hover:text-ink"
          >
            Import a CSV
          </Link>
        </div>
        {campaigns.length === 0 ? (
          <div className="mt-1 flex flex-col items-start gap-4">
            <p className="text-soft">No campaigns yet. Nothing sends until you approve it.</p>
            <form action={createSampleAction}>
              <button
                type="submit"
                className="rounded-[10px] border border-hairline px-3 py-1.5 text-sm text-soft hover:text-ink"
              >
                Try approval with a sample campaign
              </button>
            </form>
          </div>
        ) : (
          <ul className="mt-4 flex flex-col divide-y divide-hairline">
            {campaigns.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/app/campaigns/${c.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 hover:text-sky"
                >
                  <span>{c.name}</span>
                  <span className="flex items-center gap-3 text-sm text-dim">
                    {c.status === "awaiting_approval"
                      ? `${plural(c.toReview, "email", "emails")} to review`
                      : c.status === "draft"
                        ? "no emails yet"
                        : `${plural(c.approved, "email", "emails")} approved`}
                    <StatusPill status={c.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[18px] border border-hairline p-6">
        <h2 className="text-[19px] font-medium tracking-[-0.015em]">Agent activity</h2>
        {events.length === 0 ? (
          <p className="mt-1 text-soft">No agent runs yet. Every step the agents take will show here.</p>
        ) : (
          <ol className="mt-4 flex flex-col gap-1 overflow-x-auto font-mono text-sm">
            {events.map((e) => (
              <li key={e.id} className="flex gap-3 whitespace-nowrap">
                <span className={e.status === "succeeded" ? "text-mint" : e.status === "failed" ? "text-amber" : "text-dim"}>
                  {e.status === "succeeded" ? "✓" : e.status === "failed" ? "✕" : "·"}
                </span>
                <span className="text-soft">{e.agent}</span>
                <span>{e.step}</span>
                {e.count != null && <span className="text-dim">{e.count.toLocaleString("en-US")}</span>}
                {e.error && <span className="text-amber">{e.error}</span>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
