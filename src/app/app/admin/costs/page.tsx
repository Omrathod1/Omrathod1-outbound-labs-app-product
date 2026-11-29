import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getDb } from "@/db";
import { costByStep, heldBatches, workspaceCosts } from "@/lib/billing/costs";
import { COST_TARGET_SHARE } from "@/lib/billing/plans";
import { isStaff } from "@/lib/billing/roles";
import { requireSession } from "@/lib/session";
import { ReleaseButton } from "./release-button";

export const metadata: Metadata = { title: "Provider costs" };

const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(micros < 10_000_000 ? 2 : 0)}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function CostsPage() {
  return (
    <Suspense fallback={<p className="text-dim">Loading costs</p>}>
      <Costs />
    </Suspense>
  );
}

async function Costs() {
  const { user } = await requireSession();
  if (!isStaff(user.email)) notFound();
  const db = getDb();
  const [workspaces, steps, held] = await Promise.all([workspaceCosts(db), costByStep(db), heldBatches(db)]);
  const over = workspaces.filter((w) => w.cost.over).length;

  return (
    <section className="rise-in flex flex-col gap-8">
      <div>
        <p className="label">Staff only</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">Provider costs</h1>
        <p className="mt-2 max-w-2xl text-[19px] text-soft">
          AI and data cost per workspace this period. Each workspace&apos;s budget is {pct(COST_TARGET_SHARE)} of its plan
          price, or $5 on the trial.{" "}
          {over === 0 ? "No workspace is over budget." : `${over} ${over === 1 ? "workspace is" : "workspaces are"} over budget.`}
        </p>
      </div>

      {held.length > 0 && (
        <div className="rounded-[18px] border border-orange/40 p-6">
          <h2 className="text-[19px] font-medium tracking-[-0.015em]">Writing held by the cost guard</h2>
          <p className="mt-1 text-soft">These workspaces are over budget. Release a batch to let the Writer start it.</p>
          <ul className="mt-4 flex flex-col divide-y divide-hairline">
            {held.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  {h.workspace} · {h.campaign} · {h.leadCount.toLocaleString("en-US")} leads
                </span>
                <ReleaseButton batchId={h.id} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="overflow-x-auto rounded-[18px] border border-hairline p-6">
        <table className="w-full text-left text-sm">
          <thead className="text-dim">
            <tr>
              <th className="pb-2 font-normal">Workspace</th>
              <th className="pb-2 font-normal">Plan</th>
              <th className="pb-2 text-right font-normal">Emails sent</th>
              <th className="pb-2 text-right font-normal">Contacts</th>
              <th className="pb-2 text-right font-normal">Cost</th>
              <th className="pb-2 text-right font-normal">Budget used</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline font-mono">
            {workspaces.map((w) => (
              <tr key={w.id}>
                <td className="py-2 font-sans">{w.name}</td>
                <td className="py-2">{w.usage.plan.id}</td>
                <td className="py-2 text-right">{w.usage.email.used.toLocaleString("en-US")}</td>
                <td className="py-2 text-right">{w.usage.contact.used.toLocaleString("en-US")}</td>
                <td className="py-2 text-right">{usd(w.cost.costMicros)}</td>
                <td className={`py-2 text-right ${w.cost.over ? "text-amber" : "text-soft"}`}>{pct(w.cost.share)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto rounded-[18px] border border-hairline p-6">
        <h2 className="text-[19px] font-medium tracking-[-0.015em]">By step, last 30 days</h2>
        {steps.length === 0 ? (
          <p className="mt-1 text-soft">No agent steps yet.</p>
        ) : (
          <table className="mt-4 w-full text-left text-sm">
            <thead className="text-dim">
              <tr>
                <th className="pb-2 font-normal">Step</th>
                <th className="pb-2 text-right font-normal">Runs</th>
                <th className="pb-2 text-right font-normal">Items</th>
                <th className="pb-2 text-right font-normal">Cost</th>
                <th className="pb-2 text-right font-normal">Per run</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline font-mono">
              {steps.map((s) => (
                <tr key={`${s.agent}.${s.step}`}>
                  <td className="py-2">
                    <span className="text-soft">{s.agent}</span> {s.step}
                  </td>
                  <td className="py-2 text-right">{s.runs.toLocaleString("en-US")}</td>
                  <td className="py-2 text-right">{Number(s.items).toLocaleString("en-US")}</td>
                  <td className="py-2 text-right">{usd(Number(s.micros))}</td>
                  <td className="py-2 text-right text-soft">{usd(Number(s.micros) / s.runs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
