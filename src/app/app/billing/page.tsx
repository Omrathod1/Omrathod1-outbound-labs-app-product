import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getDb } from "@/db";
import { TOP_UP_PACKS } from "@/lib/billing/plans";
import { billingConnected, canManageBilling } from "@/lib/billing/roles";
import { getUsage, type Allowance } from "@/lib/billing/usage";
import { requireSession } from "@/lib/session";
import { CapForm, TopUpButton } from "./forms";

export const metadata: Metadata = { title: "Plan and usage" };

const n = (v: number) => v.toLocaleString("en-US");
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0 })}`;
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default function BillingPage() {
  return (
    <Suspense fallback={<p className="text-dim">Loading your plan</p>}>
      <Billing />
    </Suspense>
  );
}

function Meter({ label, a }: { label: string; a: Allowance }) {
  const total = a.included + a.topUps;
  const pct = total ? Math.min(100, Math.round((a.used / total) * 100)) : 100;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{label}</h3>
        <span className="font-mono text-sm text-soft">
          {n(a.used)} of {n(total)} used
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div className={`h-full rounded-full ${a.remaining === 0 ? "bg-orange" : "bg-sky"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1.5 text-sm text-dim">
        {n(a.remaining)} left. {n(a.included)} included{a.topUps ? `, ${n(a.topUps)} from top-ups` : ""}.
      </p>
    </div>
  );
}

async function Billing() {
  const { session, user } = await requireSession();
  const workspaceId = session.activeOrganizationId;
  if (!workspaceId) redirect("/app");
  const db = getDb();
  const [usage, manage] = await Promise.all([getUsage(db, workspaceId), canManageBilling(db, workspaceId, user.id)]);
  const { plan, period, billing } = usage;
  const connected = billingConnected();
  const emailPack = TOP_UP_PACKS.email!;

  return (
    <section className="rise-in flex flex-col gap-8">
      <div>
        <Link href="/app" className="text-sm text-sky hover:underline">
          ← Workspace
        </Link>
        <p className="label mt-6">Plan and usage</p>
        <h1 className="mt-2 text-[40px] leading-tight font-[450] tracking-[-0.03em]">
          {plan.name}
          {plan.monthlyPriceCents ? `, ${usd(plan.monthlyPriceCents)} a month` : ""}
        </h1>
        <p className="mt-2 max-w-2xl text-[19px] text-soft">
          {plan.resets && period.end
            ? `This period runs from ${day(period.start)} to ${day(period.end)}. Usage resets on ${day(period.end)}.`
            : "The trial includes a one-time allowance. It doesn't reset."}{" "}
          When you reach a limit, sending and contact lookups pause. Nothing is charged automatically.
        </p>
      </div>

      <div className="flex flex-col gap-6 rounded-[18px] border border-hairline p-6">
        <Meter label="Emails sent" a={usage.email} />
        <Meter label="Verified contacts" a={usage.contact} />
      </div>

      <div className="flex flex-col gap-4 rounded-[18px] border border-hairline p-6">
        <h2 className="text-[19px] font-medium tracking-[-0.015em]">Top-ups</h2>
        <p className="max-w-2xl text-soft">
          A top-up adds {n(emailPack.quantity)} emails for {usd(emailPack.priceCents)} until the period ends. You buy each one
          with a click, and only up to the cap you set. The cap starts at $0, which means no top-ups.
          {` You've used ${usd(usage.topUpSpentCents)} of your ${usd(billing.topUpCapCents)} cap this period.`}
        </p>
        {!manage && <p className="text-sm text-dim">Only a workspace owner or admin can change these.</p>}
        <CapForm capDollars={billing.topUpCapCents / 100} disabled={!manage} />
        <TopUpButton kind="email" label={`Add ${n(emailPack.quantity)} emails for ${usd(emailPack.priceCents)}`} disabled={!manage || !connected || plan.id === "trial"} />
        <p className="text-sm text-dim">
          {!connected
            ? "Payments aren't connected yet, so top-ups, upgrades and cancelling aren't available. Nothing can be charged."
            : plan.id === "trial"
              ? "Top-ups start on a paid plan."
              : "Contact top-ups come later."}
        </p>
      </div>
    </section>
  );
}
